# Notification System Design

## Stage 1

### Core Actions the Notification Platform Should Support

1. Get all notifications for a logged-in student
2. Mark a notification as read
3. Mark all notifications as read
4. Get unread notification count
5. Delete a notification

### REST API Endpoints

#### Get All Notifications
```
GET /api/notifications
```
Headers:
```
Authorization: Bearer <token>
```
Response:
```json
{
  "notifications": [
    {
      "id": "uuid",
      "type": "Placement",
      "message": "CSX Corporation hiring",
      "isRead": false,
      "createdAt": "2026-04-22T17:51:18Z"
    }
  ],
  "total": 100,
  "unreadCount": 12
}
```

#### Mark a Notification as Read
```
PATCH /api/notifications/:id/read
```
Headers:
```
Authorization: Bearer <token>
```
Response:
```json
{
  "message": "notification marked as read",
  "id": "uuid"
}
```

#### Mark All Notifications as Read
```
PATCH /api/notifications/read-all
```
Headers:
```
Authorization: Bearer <token>
```
Response:
```json
{
  "message": "all notifications marked as read"
}
```

#### Get Unread Count
```
GET /api/notifications/unread-count
```
Headers:
```
Authorization: Bearer <token>
```
Response:
```json
{
  "unreadCount": 12
}
```

#### Delete a Notification
```
DELETE /api/notifications/:id
```
Headers:
```
Authorization: Bearer <token>
```
Response:
```json
{
  "message": "notification deleted"
}
```

### Real-Time Notification Mechanism

Use **WebSockets** (via Socket.io) for real-time delivery. When a new notification is created for a student, the server emits an event to that student's socket connection.

Flow:
1. Student logs in and connects to the WebSocket server
2. Student joins a room identified by their studentID
3. When a notification is triggered, server emits to that room
4. Client receives the event and updates the UI without a page reload

```
Client connects → joins room "student:1042"
Server emits "new_notification" → client receives and shows alert
```

---

## Stage 2

### Recommended Database: PostgreSQL (Relational)

PostgreSQL is the right choice here because:
- Notifications have a clear, consistent structure (type, message, studentID, isRead, createdAt)
- We need to query by studentID and filter by isRead frequently
- Strong support for indexes, which will be critical at scale
- ACID compliance ensures notifications are never lost or duplicated

### DB Schema

```sql
CREATE TABLE students (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  createdAt TIMESTAMP DEFAULT NOW()
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  studentID INT NOT NULL REFERENCES students(id),
  type VARCHAR(20) CHECK (type IN ('Placement', 'Result', 'Event')) NOT NULL,
  message TEXT NOT NULL,
  isRead BOOLEAN DEFAULT false,
  createdAt TIMESTAMP DEFAULT NOW()
);
```

### Problems as Data Volume Increases

1. Queries on `notifications` table slow down as rows grow to millions
2. Fetching all unread notifications for a student does a full table scan
3. Sorting by `createdAt` becomes expensive without an index
4. Concurrent writes during bulk notifications can cause lock contention

### Solutions

1. Add indexes on frequently queried columns (see queries below)
2. Partition the notifications table by `createdAt` (monthly partitions)
3. Archive old notifications (older than 6 months) to a separate table
4. Use a connection pool (like pg-pool) to handle concurrent DB connections

### Indexes

```sql
CREATE INDEX idx_notifications_studentid ON notifications(studentID);
CREATE INDEX idx_notifications_isread ON notifications(isRead);
CREATE INDEX idx_notifications_createdat ON notifications(createdAt DESC);
CREATE INDEX idx_notifications_student_isread ON notifications(studentID, isRead);
```

### SQL Queries Based on Stage 1 APIs

Get all notifications for a student:
```sql
SELECT * FROM notifications
WHERE studentID = $1
ORDER BY createdAt DESC;
```

Get unread notifications for a student:
```sql
SELECT * FROM notifications
WHERE studentID = $1 AND isRead = false
ORDER BY createdAt DESC;
```

Mark a notification as read:
```sql
UPDATE notifications
SET isRead = true
WHERE id = $1 AND studentID = $2;
```

Mark all notifications as read:
```sql
UPDATE notifications
SET isRead = true
WHERE studentID = $1 AND isRead = false;
```

Get unread count:
```sql
SELECT COUNT(*) FROM notifications
WHERE studentID = $1 AND isRead = false;
```

Delete a notification:
```sql
DELETE FROM notifications
WHERE id = $1 AND studentID = $2;
```

---

## Stage 3

### Is the Original Query Accurate?

```sql
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;
```

The query is logically correct — it fetches all unread notifications for a student ordered by newest first. However it is slow because:

1. There is no index on `studentID` or `isRead`, so the database does a full table scan across 5,000,000 rows
2. `SELECT *` fetches all columns including message text which increases data transfer
3. Sorting 5 million rows by `createdAt` without an index is expensive

### Fix

Add a composite index:
```sql
CREATE INDEX idx_notifications_student_isread ON notifications(studentID, isRead);
CREATE INDEX idx_notifications_createdat ON notifications(createdAt DESC);
```

With these indexes the query goes from a full table scan to an index scan, reducing computation from O(n) to O(log n + k) where k is the number of matching rows.

### Should We Add Indexes on Every Column?

No. Adding indexes on every column is bad advice because:
- Every index takes up disk space
- Every INSERT and UPDATE has to update all indexes, slowing down writes
- For a notifications table with heavy write load (bulk notifications), this would significantly hurt write performance
- Only index columns that are actually used in WHERE, ORDER BY, or JOIN clauses

### Query to Find Students Who Got a Placement Notification in Last 7 Days

```sql
SELECT DISTINCT studentID FROM notifications
WHERE type = 'Placement'
AND createdAt >= NOW() - INTERVAL '7 days';
```

With index:
```sql
CREATE INDEX idx_notifications_type_createdat ON notifications(type, createdAt DESC);
```

---

## Stage 4

### Problem

Fetching notifications on every page load hits the database directly, causing it to get overwhelmed with read queries at scale.

### Solutions

#### Option 1: Server-Side Caching with Redis (Recommended)

Cache the notifications list for each student in Redis with a TTL of 60 seconds.

How it works:
- On page load, check Redis first
- If cache hit, return cached data (no DB query)
- If cache miss, query DB, store result in Redis, return data
- When a new notification is created or read status changes, invalidate that student's cache

Tradeoffs:
- Pros: dramatically reduces DB load, very fast reads
- Cons: adds infrastructure complexity, slight staleness (up to TTL seconds)

#### Option 2: Pagination

Instead of fetching all notifications at once, fetch only the first 20 and load more on scroll.

```sql
SELECT * FROM notifications
WHERE studentID = $1
ORDER BY createdAt DESC
LIMIT 20 OFFSET $2;
```

Tradeoffs:
- Pros: simple to implement, reduces data transfer
- Cons: does not reduce number of DB queries, just reduces their size

#### Option 3: Read Replicas

Route all read queries (GET notifications) to a read replica of the DB, keeping the primary DB free for writes.

Tradeoffs:
- Pros: scales reads horizontally
- Cons: replication lag means replica may be slightly behind primary, higher infrastructure cost

### Best Approach

Combine pagination + Redis caching. This gives the most reduction in DB load with manageable complexity.

---

## Stage 5

### Shortcomings of the Original Implementation

```
function notify_all(student_ids, message):
    for student_id in student_ids:
        send_email(student_id, message)   # calls Email API
        save_to_db(student_id, message)   # DB insert
        push_to_app(student_id, message)  # real-time push
```

1. It is synchronous and sequential — 50,000 students processed one by one is extremely slow
2. If `send_email` fails for student 200, the loop stops — remaining 49,800 students get nothing
3. No retry logic — a failed email is just lost
4. DB inserts happen one by one — very slow, should be batched
5. Email and DB save are tightly coupled — if DB is slow, email delivery is also delayed
6. No way to track which students received the notification and which did not

### Should DB Save and Email Happen Together?

No. They should be decoupled. The DB save is a fast local operation and should happen independently of the email which depends on an external API. If the email API is down, we still want the in-app notification saved.

### Redesigned Approach

Use a **message queue** (like Bull with Redis, or RabbitMQ):

1. HR clicks "Notify All"
2. Server immediately saves all 50,000 notifications to DB in a single batch insert
3. Server pushes 50,000 jobs to a queue
4. Multiple worker processes consume from the queue and send emails in parallel
5. If a job fails, the queue retries it automatically up to 3 times
6. In-app push happens via WebSocket after DB save, independently of email

### Revised Pseudocode

```
function notify_all(student_ids, message):
    // batch insert all notifications to DB at once
    batch_save_to_db(student_ids, message)

    // push real-time in-app notification via websocket
    for student_id in student_ids:
        push_to_app(student_id, message)

    // add email jobs to queue for async processing
    for student_id in student_ids:
        queue.add("send_email", { student_id, message })

// worker picks up jobs from queue
worker.process("send_email", function(job):
    result = send_email(job.student_id, job.message)
    if result.failed:
        throw error  // queue retries automatically
)
```

This way:
- DB save and in-app push happen immediately and fast
- Email failures do not affect other students
- Failed emails are retried automatically
- The system can process emails in parallel across multiple workers

---

## Stage 6

### Approach for Priority Inbox

Notifications are ranked using a combination of type weight and recency.

Type weights:
- Placement = 3
- Result = 2
- Event = 1

For each notification a score is calculated as:

```
score = typeWeight * 1000 + recencyScore
```

Recency score is calculated by how recent the notification is relative to the oldest one in the list, scaled to a range of 0-999. This ensures type weight always dominates but recency breaks ties within the same type.

### Maintaining Top 10 Efficiently as New Notifications Come In

Use a **min-heap of size 10**. When a new notification arrives:
- If heap size < 10, add it directly
- If its score > minimum score in heap, replace the minimum
- Otherwise discard it

This gives O(log 10) = O(1) effectively per new notification instead of re-sorting the entire list.