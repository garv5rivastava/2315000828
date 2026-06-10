require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const express = require('express');
const { Log } = require('../logging_middleware/logger');

const app = express();
app.use(express.json());

const TOKEN = process.env.ACCESS_TOKEN;

const HEADERS = {
    "Authorization": "Bearer " + TOKEN,
    "Content-Type": "application/json"
};

const TYPE_WEIGHT = {
    "Placement": 3,
    "Result": 2,
    "Event": 1
};

async function getNotifications() {
    Log("backend", "info", "service", "fetching notifications from API");

    const response = await fetch("http://4.224.186.213/evaluation-service/notifications", {
        method: "GET",
        headers: HEADERS
    });

    if (!response.ok) {
        Log("backend", "error", "service", "notifications API failed: " + response.status);
        throw new Error("notifications API failed with status " + response.status);
    }

    const data = await response.json();
    Log("backend", "info", "service", "fetched " + data.notifications.length + " notifications");
    return data.notifications;
}

function getScore(notification, oldestTime, newestTime) {
    const weight = TYPE_WEIGHT[notification.Type] || 0;

    const notifTime = new Date(notification.Timestamp).getTime();
    const range = newestTime - oldestTime || 1;
    const recencyScore = Math.floor(((notifTime - oldestTime) / range) * 999);

    return weight * 1000 + recencyScore;
}

function getTopN(notifications, n) {
    Log("backend", "info", "service", "calculating top " + n + " notifications");

    if (notifications.length === 0) {
        return [];
    }

    const times = notifications.map(n => new Date(n.Timestamp).getTime());
    const oldestTime = Math.min(...times);
    const newestTime = Math.max(...times);

    const scored = notifications.map(notif => ({
        ...notif,
        score: getScore(notif, oldestTime, newestTime)
    }));

    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, n);
}

app.get('/notifications/top', async (req, res) => {
    Log("backend", "info", "route", "GET /notifications/top called");

    const n = parseInt(req.query.n) || 10;

    try {
        const notifications = await getNotifications();
        const top = getTopN(notifications, n);

        Log("backend", "info", "route", "returning top " + top.length + " notifications");

        res.status(200).json({
            message: "top " + n + " notifications fetched successfully",
            total: notifications.length,
            showing: top.length,
            notifications: top.map(n => ({
                id: n.ID,
                type: n.Type,
                message: n.Message,
                timestamp: n.Timestamp,
                score: n.score
            }))
        });

    } catch (err) {
        Log("backend", "fatal", "service", "error fetching notifications: " + err.message);
        res.status(500).json({ error: err.message });
    }
});

app.listen(3001, () => {
    Log("backend", "info", "service", "notification server on port 3001");
    console.log("notification server running on http://localhost:3001");
});