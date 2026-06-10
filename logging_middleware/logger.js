require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const ACCESS_TOKEN = process.env.ACCESS_TOKEN;

const VALID_STACKS = ["backend", "frontend"];
const VALID_LEVELS = ["debug", "info", "warn", "error", "fatal"];
const VALID_PACKAGES_BACKEND = ["cache", "controller", "cron_job", "db", "domain", "handler", "repository", "route", "service"];
const VALID_PACKAGES_FRONTEND = ["api", "component", "hook", "page", "state", "style"];
const VALID_PACKAGES_BOTH = ["auth", "config", "middleware", "utils"];

async function Log(stack, level, pkg, message) {
    if (!VALID_STACKS.includes(stack)) {
        console.error("invalid stack value:", stack);
        return;
    }

    if (!VALID_LEVELS.includes(level)) {
        console.error("invalid level value:", level);
        return;
    }

    const allValidPackages = [...VALID_PACKAGES_BOTH];
    if (stack === "backend") {
        allValidPackages.push(...VALID_PACKAGES_BACKEND);
    } else {
        allValidPackages.push(...VALID_PACKAGES_FRONTEND);
    }

    if (!allValidPackages.includes(pkg)) {
        console.error("invalid package value for stack", stack, ":", pkg);
        return;
    }

    try {
        const response = await fetch("http://4.224.186.213/evaluation-service/logs", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + ACCESS_TOKEN
            },
            body: JSON.stringify({
                stack: stack,
                level: level,
                package: pkg,
                message: message
            })
        });

        const data = await response.json();

        if (response.ok) {
            console.log("log sent:", data.logID);
        } else {
            console.error("failed to send log:", data);
        }
    } catch (err) {
        console.error("error sending log:", err.message);
    }
}

module.exports = { Log };