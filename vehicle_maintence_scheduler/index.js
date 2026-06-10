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

async function getDepots() {
    Log("backend", "info", "service", "fetching depots from API");

    const response = await fetch("http://4.224.186.213/evaluation-service/depots", {
        method: "GET",
        headers: HEADERS
    });

    if (!response.ok) {
        Log("backend", "error", "service", "depots API failed: " + response.status);
        throw new Error("depots API failed with status " + response.status);
    }

    const data = await response.json();
    Log("backend", "info", "service", "fetched " + data.depots.length + " depots");
    return data.depots;
}

async function getVehicles() {
    Log("backend", "info", "service", "fetching vehicles from API");

    const response = await fetch("http://4.224.186.213/evaluation-service/vehicles", {
        method: "GET",
        headers: HEADERS
    });

    if (!response.ok) {
        Log("backend", "error", "service", "vehicles API failed: " + response.status);
        throw new Error("vehicles API failed with status " + response.status);
    }

    const data = await response.json();
    Log("backend", "info", "service", "fetched " + data.vehicles.length + " vehicles");
    return data.vehicles;
}

function runKnapsack(tasks, capacity) {
    Log("backend", "info", "service", "running knapsack, capacity: " + capacity);

    const n = tasks.length;

    const dp = [];
    for (let i = 0; i <= n; i++) {
        dp[i] = new Array(capacity + 1).fill(0);
    }

    for (let i = 1; i <= n; i++) {
        for (let w = 0; w <= capacity; w++) {
            if (tasks[i - 1].Duration <= w) {
                dp[i][w] = Math.max(
                    dp[i - 1][w],
                    dp[i - 1][w - tasks[i - 1].Duration] + tasks[i - 1].Impact
                );
            } else {
                dp[i][w] = dp[i - 1][w];
            }
        }
    }

    const selected = [];
    let w = capacity;
    for (let i = n; i > 0; i--) {
        if (dp[i][w] !== dp[i - 1][w]) {
            selected.push(tasks[i - 1]);
            w -= tasks[i - 1].Duration;
        }
    }

    Log("backend", "info", "service", "knapsack done, impact: " + dp[n][capacity]);

    return {
        selectedTasks: selected,
        totalImpact: dp[n][capacity]
    };
}

app.post('/schedule', async (req, res) => {
    Log("backend", "info", "route", "POST /schedule called");

    try {
        const depots = await getDepots();
        const vehicles = await getVehicles();

        const results = [];

        for (const depot of depots) {
            Log("backend", "info", "service", "processing depot: " + depot.ID);

            const result = runKnapsack(vehicles, depot.MechanicHours);

            results.push({
                depotID: depot.ID,
                mechanicHoursAvailable: depot.MechanicHours,
                totalImpactScore: result.totalImpact,
                tasksSelected: result.selectedTasks.length,
                selectedTasks: result.selectedTasks
            });

            Log("backend", "info", "service", "depot " + depot.ID + " done, impact: " + result.totalImpact);
        }

        Log("backend", "info", "route", "schedule completed for all depots");

        res.status(200).json({
            message: "scheduling completed successfully",
            totalDepots: results.length,
            results: results
        });

    } catch (err) {
        Log("backend", "fatal", "service", "scheduler error: " + err.message);
        res.status(500).json({ error: err.message });
    }
});

app.listen(3000, () => {
    Log("backend", "info", "service", "server running on port 3000");
    console.log("server running on http://localhost:3000");
});