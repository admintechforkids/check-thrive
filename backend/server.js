const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const { Task } = require("./models/Task");

const app = express();
const PORT = Number(process.env.PORT) || 5001;
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/checkthrive";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "tasks.json");

/** @type {"mongo" | "file"} */
let storeMode = "file";

function defaultTasks() {
  return [];
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify(defaultTasks(), null, 2),
      "utf8"
    );
  }
}

function readFileTasks() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("Failed to read tasks.json, recreating empty list:", err.message);
    const tasks = defaultTasks();
    writeFileTasks(tasks);
    return tasks;
  }
}

function writeFileTasks(tasks) {
  ensureDataFile();
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tasks, null, 2), "utf8");
  fs.renameSync(tmp, DATA_FILE);
}

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function parseTitle(value) {
  if (typeof value !== "string") {
    return { error: "Title is required" };
  }
  const title = value.trim();
  if (!title) {
    return { error: "Title is required" };
  }
  if (title.length > 200) {
    return { error: "Title must be 200 characters or fewer" };
  }
  return { value: title };
}

function toPublicTask(task) {
  if (!task) return task;
  if (typeof task.toJSON === "function") {
    return task.toJSON();
  }
  return {
    id: String(task.id),
    title: task.title,
    isCompleted: !!task.isCompleted,
    isPrioritized: !!task.isPrioritized,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function requireAdmin(req, res) {
  if (process.env.NODE_ENV === "production" && !ADMIN_TOKEN) {
    res.status(403).json({ error: "Destructive endpoints are disabled" });
    return false;
  }

  if (ADMIN_TOKEN) {
    const token = req.get("x-admin-token") || "";
    if (token !== ADMIN_TOKEN) {
      res.status(403).json({ error: "Forbidden" });
      return false;
    }
  }

  return true;
}

const corsOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean)
  : true;

app.use(
  cors({
    origin: corsOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Admin-Token"],
  })
);
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    store: storeMode,
    dataFile: storeMode === "file" ? DATA_FILE : null,
  });
});

app.get("/", (_req, res) => {
  res.send(
    '<h1>CheckThrive backend</h1><p>API is available at <a href="/api/tasks">/api/tasks</a></p>'
  );
});

app.get("/api/message", (_req, res) => {
  res.json({ text: "Hello from backend!" });
});

app.get("/api/tasks", async (_req, res) => {
  try {
    if (storeMode === "mongo") {
      const docs = await Task.find().sort({ createdAt: -1 });
      return res.json(docs.map((doc) => toPublicTask(doc)));
    }

    const tasks = readFileTasks()
      .slice()
      .sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );
    return res.json(tasks.map(toPublicTask));
  } catch (err) {
    console.error("GET /api/tasks failed:", err);
    res.status(500).json({ error: "Failed to load tasks" });
  }
});

app.post("/api/tasks", async (req, res) => {
  const parsed = parseTitle(req.body?.title);
  if (parsed.error) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    if (storeMode === "mongo") {
      const doc = await Task.create({
        title: parsed.value,
        isCompleted: false,
        isPrioritized: false,
      });
      return res.status(201).json(toPublicTask(doc));
    }

    const tasks = readFileTasks();
    const now = new Date().toISOString();
    const task = {
      id: crypto.randomUUID(),
      title: parsed.value,
      isCompleted: false,
      isPrioritized: false,
      createdAt: now,
      updatedAt: now,
    };
    tasks.push(task);
    writeFileTasks(tasks);
    res.status(201).json(toPublicTask(task));
  } catch (err) {
    console.error("POST /api/tasks failed:", err);
    res.status(500).json({ error: "Failed to create task" });
  }
});

// Seed sample tasks (replaces current list). Protected destructive op.
app.post("/api/tasks/run", async (req, res) => {
  if (!requireAdmin(req, res)) return;

  const seed = [
    { title: "Props", isCompleted: false, isPrioritized: false },
    { title: "State", isCompleted: false, isPrioritized: false },
    { title: "Context", isCompleted: false, isPrioritized: false },
  ];

  try {
    if (storeMode === "mongo") {
      await Task.deleteMany({});
      const docs = await Task.insertMany(seed);
      return res.status(201).json(docs.map((doc) => toPublicTask(doc)));
    }

    const now = new Date().toISOString();
    const tasks = seed.map((item) => ({
      id: crypto.randomUUID(),
      ...item,
      createdAt: now,
      updatedAt: now,
    }));
    writeFileTasks(tasks);
    return res.status(201).json(tasks.map(toPublicTask));
  } catch (err) {
    console.error("POST /api/tasks/run failed:", err);
    res.status(500).json({ error: "Failed to seed tasks" });
  }
});

app.put("/api/tasks/:id", async (req, res) => {
  const { id } = req.params;
  const { title, isCompleted, isPrioritized } = req.body || {};

  try {
    const update = {};

    if (title !== undefined) {
      const parsed = parseTitle(title);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
      }
      update.title = parsed.value;
    }

    if (isCompleted !== undefined) {
      if (typeof isCompleted !== "boolean") {
        return res.status(400).json({ error: "isCompleted must be a boolean" });
      }
      update.isCompleted = isCompleted;
    }

    if (isPrioritized !== undefined) {
      if (typeof isPrioritized !== "boolean") {
        return res.status(400).json({ error: "isPrioritized must be a boolean" });
      }
      update.isPrioritized = isPrioritized;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: "No valid fields to update" });
    }

    if (storeMode === "mongo") {
      if (!isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid task id" });
      }

      const doc = await Task.findByIdAndUpdate(id, update, {
        new: true,
        runValidators: true,
      });
      if (!doc) {
        return res.status(404).json({ error: "Task not found" });
      }
      return res.json(toPublicTask(doc));
    }

    const tasks = readFileTasks();
    const index = tasks.findIndex((task) => String(task.id) === String(id));
    if (index === -1) {
      return res.status(404).json({ error: "Task not found" });
    }

    const updated = {
      ...tasks[index],
      ...update,
      updatedAt: new Date().toISOString(),
    };
    tasks[index] = updated;
    writeFileTasks(tasks);
    res.json(toPublicTask(updated));
  } catch (err) {
    console.error("PUT /api/tasks/:id failed:", err);
    res.status(500).json({ error: "Failed to update task" });
  }
});

app.delete("/api/tasks/:id", async (req, res) => {
  const { id } = req.params;

  try {
    if (storeMode === "mongo") {
      if (!isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid task id" });
      }

      const doc = await Task.findByIdAndDelete(id);
      if (!doc) {
        return res.status(404).json({ error: "Task not found" });
      }
      return res.status(204).end();
    }

    const tasks = readFileTasks();
    const index = tasks.findIndex((task) => String(task.id) === String(id));
    if (index === -1) {
      return res.status(404).json({ error: "Task not found" });
    }

    tasks.splice(index, 1);
    writeFileTasks(tasks);
    res.status(204).end();
  } catch (err) {
    console.error("DELETE /api/tasks/:id failed:", err);
    res.status(500).json({ error: "Failed to delete task" });
  }
});

// Delete all tasks. Protected destructive op.
app.delete("/api/tasks", async (req, res) => {
  if (!requireAdmin(req, res)) return;

  try {
    if (storeMode === "mongo") {
      await Task.deleteMany({});
      return res.status(204).end();
    }

    writeFileTasks([]);
    res.status(204).end();
  } catch (err) {
    console.error("DELETE /api/tasks failed:", err);
    res.status(500).json({ error: "Failed to delete tasks" });
  }
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => resolve(server));
    server.once("error", reject);
  });
}

function mongoUnavailableReason(err) {
  const msg = String(err?.message || err || "");

  if (err?.code === "ECONNREFUSED" || msg.includes("ECONNREFUSED")) {
    return "nothing is listening on the MongoDB port (is mongod running?)";
  }
  if (msg.includes("ENOTFOUND")) {
    return "MongoDB host name could not be resolved";
  }
  if (msg.includes("Authentication failed")) {
    return "MongoDB authentication failed (check username/password)";
  }
  if (msg.includes("timed out") || msg.includes("Timeout")) {
    return "timed out while connecting to MongoDB";
  }

  return msg || "unknown connection error";
}

async function start() {
  try {
    mongoose.set("bufferCommands", false);
    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 2000,
    });
    storeMode = "mongo";
  } catch (err) {
    storeMode = "file";
    ensureDataFile();

    console.warn("MongoDB is not available.");
    console.warn(`  Tried:  ${MONGODB_URI}`);
    console.warn(`  Reason: ${mongoUnavailableReason(err)}`);
    console.warn("  Falling back to local JSON file storage.");
    console.warn(
      `  File:   ${path.relative(process.cwd(), DATA_FILE) || DATA_FILE}`
    );
    console.warn(
      "  Tip:    start MongoDB, or set MONGODB_URI if it runs elsewhere."
    );
    console.warn("");
  }

  try {
    await listen(PORT);

    console.log("CheckThrive API is ready");
    console.log(`  URL:    http://localhost:${PORT}`);
    console.log(
      `  Store:  ${
        storeMode === "mongo"
          ? `MongoDB (${MONGODB_URI})`
          : `JSON file (${path.relative(process.cwd(), DATA_FILE) || DATA_FILE})`
      }`
    );
    console.log("  Health: GET /health");
  } catch (err) {
    if (err.code === "EADDRINUSE") {
      console.error(`Could not start: port ${PORT} is already in use.`);
      console.error(`  Free it:  lsof -nP -iTCP:${PORT} -sTCP:LISTEN`);
      console.error(`  Or run:   PORT=5002 npm start`);
      process.exit(1);
    }
    throw err;
  }
}

start();
