const express = require("express");
const cors = require("cors");
const path = require("path");
const crypto = require("crypto");
const supabase = require("./db");

const app = express();
const PORT = process.env.PORT || 5000;

const ROOT = path.join(__dirname, "..");

app.use(cors());
app.use(express.json({ limit: "5mb" }));

// Prevent public access to backend files
app.use((req, res, next) => {
  if (
    req.path.startsWith("/backend") ||
    req.path.startsWith("/node_modules")
  ) {
    return res.sendStatus(404);
  }
  next();
});

// =========================
// CONFIGURATION
// =========================

const BATCHES = [
  "2024-2027",
  "2025-2028",
  "2026-2029"
];

const PREFIX = {
  CS: "c4s",
  AI: "a3s",
  BCA: "b2s",
  DSA: "d6s"
};

const EXPIRY_DATE = {
  "2024-2027": "2027-05-29",
  "2025-2028": "2028-05-29",
  "2026-2029": "2029-05-29"
};

const adminTokens = new Set();

// Staff and council are temporary.
// They are NOT stored in Supabase.
let staffData = [];
let councilData = [];

let staffId = 1;
let councilId = 1;

// =========================
// HELPERS
// =========================

function sendError(res, error, status = 500) {
  console.error(error);

  return res.status(status).json({
    message: error.message || "Server error"
  });
}

function isBatchExpired(batch) {
  const expiry = EXPIRY_DATE[batch];

  if (!expiry) return true;

  return new Date() > new Date(expiry + "T23:59:59");
}

function hashPassword(password) {
  return crypto
    .createHash("sha256")
    .update(password)
    .digest("hex");
}

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.substring(7)
    : "";

  if (!token || !adminTokens.has(token)) {
    return res.status(401).json({
      message: "Admin login required"
    });
  }

  next();
}

function mapEvent(row) {
  return {
    id: row.id,
    name: row.event_name,
    event_date: row.event_date,
    venue: row.venue,
    event_time: row.event_time,
    team_info: row.team_info,
    details_url: row.details_url,
    description: row.description,
    image: row.image_url,
    created_at: row.created_at
  };
}

function mapStudent(row) {
  return {
    id: row.id,
    name: row.full_name,
    register_number: row.register_number,
    batch: row.batch,
    domain: row.department,
    qr_token: row.qr_token,
    created_at: row.created_at
  };
}

function mapEnrollment(row) {
  return {
    id: row.id,
    event_type: row.event_type,
    venue: row.venue,
    participant_event: row.event_name,
    status: row.participation_status,
    event_date: row.event_date,
    certificate_url: row.certificate_url,
    created_at: row.created_at
  };
}

async function getCount(table) {
  const { count, error } = await supabase
    .from(table)
    .select("id", {
      count: "exact",
      head: true
    });

  if (error) throw error;

  return count || 0;
}

// =========================
// HEALTH CHECK
// =========================

app.get("/api/health", (req, res) => {
  res.json({
    status: "OK",
    message: "MI Club server running",
    staffRoutes: true
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(ROOT, "index.html"));
});

// =========================
// ADMIN LOGIN
// =========================

app.post("/admin/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        message: "Username and password required"
      });
    }

    const { data, error } = await supabase
      .from("admin_users")
      .select("id, username, password_hash, role")
      .eq("username", username.trim())
      .maybeSingle();

    if (error) throw error;

    if (
      !data ||
      data.password_hash !== hashPassword(password)
    ) {
      return res.status(401).json({
        message: "Invalid username or password"
      });
    }

    const token = crypto
      .randomBytes(32)
      .toString("hex");

    adminTokens.add(token);

    res.json({
      success: true,
      token,
      username: data.username,
      role: data.role
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// ADMIN DASHBOARD
// =========================

app.get(
  "/admin/analytics",
  requireAdmin,
  async (req, res) => {
    try {
      const [
        students,
        enrollments,
        events,
        feedback
      ] = await Promise.all([
        getCount("students"),
        getCount("event_enrollments"),
        getCount("club_events"),
        getCount("feedback")
      ]);

      // Page-view tracking has not been configured yet.
      // These values will remain zero until analytics storage
      // is implemented.

      const daily = [];

      for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);

        daily.push({
          day: date.toLocaleDateString("en-IN", {
            weekday: "short"
          }),
          views: 0
        });
      }

      res.json({
        uniqueVisitors: 0,
        pageViews: 0,
        students,
        enrollments,
        staff: staffData.length,
        council: councilData.length,
        events,
        feedback,
        daily
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// STAFF - TEMPORARY MEMORY
// =========================

app.get(
  "/admin/staff",
  requireAdmin,
  (req, res) => {
    res.json(staffData);
  }
);

app.post(
  "/admin/staff",
  requireAdmin,
  (req, res) => {
    const { name, designation, qualification, description, image } =
      req.body;

    if (!name || !designation || !image) {
      return res.status(400).json({
        message: "Name, designation and image required"
      });
    }

    const item = {
      id: staffId++,
      name,
      designation,
      qualification: qualification || "",
      description: description || "",
      image
    };

    staffData.push(item);

    res.json({
      success: true,
      message: "Staff added",
      data: item
    });
  }
);

app.put(
  "/admin/staff/:id",
  requireAdmin,
  (req, res) => {
    const id = Number(req.params.id);

    const index = staffData.findIndex(
      item => item.id === id
    );

    if (index === -1) {
      return res.status(404).json({
        message: "Staff not found"
      });
    }

    staffData[index] = {
      ...staffData[index],
      ...req.body,
      id
    };

    res.json({
      success: true,
      message: "Staff updated"
    });
  }
);

app.delete(
  "/admin/staff/:id",
  requireAdmin,
  (req, res) => {
    const id = Number(req.params.id);

    const oldLength = staffData.length;

    staffData = staffData.filter(
      item => item.id !== id
    );

    if (staffData.length === oldLength) {
      return res.status(404).json({
        message: "Staff not found"
      });
    }

    res.json({
      success: true,
      message: "Staff deleted"
    });
  }
);

// =========================
// PUBLIC STAFF LIST
// =========================

app.get("/api/public/staff", (req, res) => {
  res.json(staffData);
});

// =========================
// COUNCIL - TEMPORARY MEMORY
// =========================

app.get(
  "/admin/council",
  requireAdmin,
  (req, res) => {
    res.json(councilData);
  }
);

app.post(
  "/admin/council",
  requireAdmin,
  (req, res) => {
    const { name, designation, description, image } =
      req.body;

    if (!name || !designation || !image) {
      return res.status(400).json({
        message: "Name, designation and image required"
      });
    }

    const item = {
      id: councilId++,
      name,
      designation,
      description: description || "",
      image
    };

    councilData.push(item);

    res.json({
      success: true,
      message: "Council member added",
      data: item
    });
  }
);

app.put(
  "/admin/council/:id",
  requireAdmin,
  (req, res) => {
    const id = Number(req.params.id);

    const index = councilData.findIndex(
      item => item.id === id
    );

    if (index === -1) {
      return res.status(404).json({
        message: "Council member not found"
      });
    }

    councilData[index] = {
      ...councilData[index],
      ...req.body,
      id
    };

    res.json({
      success: true,
      message: "Council member updated"
    });
  }
);

app.delete(
  "/admin/council/:id",
  requireAdmin,
  (req, res) => {
    const id = Number(req.params.id);

    const oldLength = councilData.length;

    councilData = councilData.filter(
      item => item.id !== id
    );

    if (councilData.length === oldLength) {
      return res.status(404).json({
        message: "Council member not found"
      });
    }

    res.json({
      success: true,
      message: "Council member deleted"
    });
  }
);

// =========================
// PUBLIC COUNCIL LIST
// =========================

app.get("/api/public/council", (req, res) => {
  res.json(councilData);
});

// =========================
// ADMIN EVENTS
// =========================

app.get(
  "/admin/events",
  requireAdmin,
  async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("club_events")
        .select("*")
        .order("created_at", {
          ascending: false
        });

      if (error) throw error;

      res.json(data.map(mapEvent));

    } catch (error) {
      sendError(res, error);
    }
  }
);

app.post(
  "/admin/events",
  requireAdmin,
  async (req, res) => {
    try {
      const {
        name,
        event_date,
        venue,
        event_time,
        team_info,
        details_url,
        description,
        image
      } = req.body;

      if (!name || !venue || !image) {
        return res.status(400).json({
          message: "Event name, venue and image required"
        });
      }

      const { data, error } = await supabase
        .from("club_events")
        .insert({
          event_name: name,
          event_date: event_date || null,
          venue,
          event_time: event_time || null,
          team_info: team_info || null,
          details_url: details_url || null,
          description: description || null,
          image_url: image
        })
        .select()
        .single();

      if (error) throw error;

      res.json({
        success: true,
        message: "Event added",
        data: mapEvent(data)
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

app.put(
  "/admin/events/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const {
        name,
        event_date,
        venue,
        event_time,
        team_info,
        details_url,
        description,
        image
      } = req.body;

      const { data, error } = await supabase
        .from("club_events")
        .update({
          event_name: name,
          event_date: event_date || null,
          venue,
          event_time: event_time || null,
          team_info: team_info || null,
          details_url: details_url || null,
          description: description || null,
          image_url: image
        })
        .eq("id", req.params.id)
        .select()
        .single();

      if (error) throw error;

      res.json({
        success: true,
        message: "Event updated",
        data: mapEvent(data)
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

app.delete(
  "/admin/events/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const { error } = await supabase
        .from("club_events")
        .delete()
        .eq("id", req.params.id);

      if (error) throw error;

      res.json({
        success: true,
        message: "Event deleted"
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// PUBLIC EVENTS
// =========================

app.get(
  "/api/public/events",
  async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("club_events")
        .select("*")
        .order("event_date", {
          ascending: true,
          nullsFirst: false
        });

      if (error) throw error;

      res.json(data.map(mapEvent));

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// PUBLIC STAFF AND COUNCIL
// =========================

app.get("/api/public/staff", (req, res) => {
  res.json(staffData);
});

app.get("/api/public/council", (req, res) => {
  res.json(councilData);
});

// =========================
// ADMIN FEEDBACK
// =========================

app.get(
  "/admin/feedback",
  requireAdmin,
  async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("feedback")
        .select("*")
        .order("created_at", {
          ascending: false
        });

      if (error) throw error;

      res.json(
        data.map(row => ({
          id: row.id,
          name: row.student_name,
          register_number: row.register_number,
          message: row.message,
          created_at: row.created_at
        }))
      );

    } catch (error) {
      sendError(res, error);
    }
  }
);

app.delete(
  "/admin/feedback/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const { error } = await supabase
        .from("feedback")
        .delete()
        .eq("id", req.params.id);

      if (error) throw error;

      res.json({
        success: true,
        message: "Feedback deleted"
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// ADMIN STUDENTS
// =========================

app.get(
  "/admin/students",
  requireAdmin,
  async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("students")
        .select("*")
        .order("created_at", {
          ascending: false
        });

      if (error) throw error;

      res.json(data.map(mapStudent));

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// STUDENT REGISTRATION
// =========================

app.post("/register", async (req, res) => {
  try {
    const {
      name,
      batch,
      domain,
      registerNumber
    } = req.body;

    if (
      !name ||
      !batch ||
      !domain ||
      !registerNumber
    ) {
      return res.status(400).json({
        message: "All fields are required"
      });
    }

    if (!BATCHES.includes(batch)) {
      return res.status(400).json({
        message: "Invalid batch"
      });
    }

    if (isBatchExpired(batch)) {
      return res.status(400).json({
        message: "This batch registration has expired"
      });
    }

    const domainKey = domain.toUpperCase().trim();
    const prefix = PREFIX[domainKey];

    if (!prefix) {
      return res.status(400).json({
        message: "Invalid department"
      });
    }

    if (
      !registerNumber
        .toLowerCase()
        .startsWith(prefix)
    ) {
      return res.status(400).json({
        message: "Register number does not match department"
      });
    }

    const { data: existing, error: findError } =
      await supabase
        .from("students")
        .select("*")
        .eq("register_number", registerNumber.trim())
        .maybeSingle();

    if (findError) throw findError;

    if (existing) {
      if (
        existing.full_name.toLowerCase() === name.trim().toLowerCase() &&
        existing.batch === batch &&
        existing.department.toLowerCase() === domainKey.toLowerCase()
      ) {
        return res.status(409).json({
          message: "You are already registered"
        });
      }

      return res.status(409).json({
        message: "Register number already exists"
      });
    }

    const { data, error } = await supabase
      .from("students")
      .insert({
        full_name: name.trim(),
        register_number: registerNumber.trim(),
        batch,
        department: domainKey,
        qr_token: crypto.randomBytes(16).toString("hex")
      })
      .select()
      .single();

    if (error) throw error;

    res.json({
      success: true,
      message: "Registration successful",
      student: mapStudent(data)
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// STUDENT LOGIN
// =========================

app.post("/login", async (req, res) => {
  try {
    const {
      name,
      batch,
      registerNumber
    } = req.body;

    if (!name || !batch || !registerNumber) {
      return res.status(400).json({
        message: "All fields are required"
      });
    }

    const { data, error } = await supabase
      .from("students")
      .select("*")
      .eq("register_number", registerNumber.trim())
      .maybeSingle();

    if (error) throw error;

    if (
      !data ||
      data.full_name.toLowerCase() !== name.trim().toLowerCase() ||
      data.batch !== batch
    ) {
      return res.status(401).json({
        message: "Invalid student details"
      });
    }

    if (isBatchExpired(data.batch)) {
      return res.status(403).json({
        message: "Your batch access has expired"
      });
    }

    // Old students may not have a QR token yet - create one now
    if (!data.qr_token) {
      const newToken = crypto.randomBytes(16).toString("hex");

      const { data: updated, error: tokenError } = await supabase
        .from("students")
        .update({ qr_token: newToken })
        .eq("id", data.id)
        .select()
        .single();

      if (tokenError) throw tokenError;

      data.qr_token = updated.qr_token;
    }

    const participant = {
      name: data.full_name,
      registerNumber: data.register_number,
      batch: data.batch,
      domain: data.department,
      qrToken: data.qr_token
    };

    res.json({
      success: true,
      participant,
      student: participant
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// STAFF ACCOUNTS (name + password)
// Table: staff_users  (see staff_users.sql)
// =========================

function hashStaffPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");

  return `${salt}:${hash}`;
}

function verifyStaffPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":");

  if (!salt || !hash) return false;

  const known = Buffer.from(hash, "hex");
  const test = crypto.scryptSync(password, salt, known.length);

  return crypto.timingSafeEqual(known, test);
}

// Stop password guessing: 8 wrong tries per name -> wait 15 minutes
const staffLoginFails = new Map();
const MAX_STAFF_FAILS = 8;
const STAFF_LOCK_MS = 15 * 60 * 1000;

function isStaffLocked(key) {
  const entry = staffLoginFails.get(key);

  if (!entry) return false;

  if (Date.now() > entry.until) {
    staffLoginFails.delete(key);
    return false;
  }

  return entry.count >= MAX_STAFF_FAILS;
}

function addStaffFail(key) {
  const entry = staffLoginFails.get(key) || {
    count: 0,
    until: Date.now() + STAFF_LOCK_MS
  };

  entry.count += 1;
  staffLoginFails.set(key, entry);
}

app.post("/staff/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const password = String(req.body.password || "");

    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({
        message: "Enter a valid name"
      });
    }

    if (password.length < 6 || password.length > 100) {
      return res.status(400).json({
        message: "Password must be 6 to 100 characters"
      });
    }

    const nameKey = name.toLowerCase().replace(/\s+/g, " ");

    const { data: existing, error: findError } = await supabase
      .from("staff_users")
      .select("id")
      .eq("name_key", nameKey)
      .maybeSingle();

    if (findError) throw findError;

    if (existing) {
      return res.status(409).json({
        message: "This staff name is already registered. Please login."
      });
    }

    const { data, error } = await supabase
      .from("staff_users")
      .insert({
        full_name: name,
        name_key: nameKey,
        password_hash: hashStaffPassword(password)
      })
      .select("id, full_name")
      .single();

    if (error) {
      // unique index hit by a double click
      if (error.code === "23505") {
        return res.status(409).json({
          message: "This staff name is already registered. Please login."
        });
      }

      throw error;
    }

    res.json({
      success: true,
      message: "Staff account saved",
      staff: { id: data.id, name: data.full_name }
    });

  } catch (error) {
    sendError(res, error);
  }
});

app.post("/staff/login", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const password = String(req.body.password || "");

    if (!name || !password) {
      return res.status(400).json({
        message: "Name and password required"
      });
    }

    const nameKey = name.toLowerCase().replace(/\s+/g, " ");

    if (isStaffLocked(nameKey)) {
      return res.status(429).json({
        message: "Too many wrong attempts. Try again after 15 minutes."
      });
    }

    const { data, error } = await supabase
      .from("staff_users")
      .select("id, full_name, password_hash")
      .eq("name_key", nameKey)
      .maybeSingle();

    if (error) throw error;

    if (!data || !verifyStaffPassword(password, data.password_hash)) {
      addStaffFail(nameKey);

      return res.status(401).json({
        message: "Invalid name or password"
      });
    }

    staffLoginFails.delete(nameKey);

    res.json({
      success: true,
      staff: { id: data.id, name: data.full_name }
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// EVENT ENROLLMENT
// =========================

app.post("/event-enroll", async (req, res) => {
  try {
    const {
      qrToken,
      eventType,
      venue,
      participantEvent,
      status,
      eventDate
    } = req.body;

    if (
      !qrToken ||
      !eventType ||
      !venue ||
      !participantEvent ||
      !status ||
      !eventDate
    ) {
      return res.status(400).json({
        message: "All event details are required"
      });
    }

    const { data: student, error: studentError } =
      await supabase
        .from("students")
        .select("id")
        .eq("qr_token", qrToken)
        .maybeSingle();

    if (studentError) throw studentError;

    if (!student) {
      return res.status(404).json({
        message: "Student not found"
      });
    }

    // Every participation is a separate record.
    // The same student can participate in the same event
    // on multiple dates.

    const { data, error } = await supabase
      .from("event_enrollments")
      .insert({
        student_id: student.id,
        event_type: eventType,
        venue,
        event_name: participantEvent,
        participation_status: status,
        event_date: eventDate
      })
      .select()
      .single();

    if (error) throw error;

    res.json({
      success: true,
      message: "Event enrollment successful",
      data: mapEnrollment(data)
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// STUDENT PROFILE
// =========================

app.get(
  "/api/student/:token",
  async (req, res) => {
    try {
      const { data: student, error: studentError } =
        await supabase
          .from("students")
          .select("*")
          .eq("qr_token", req.params.token)
          .maybeSingle();

      if (studentError) throw studentError;

      if (!student) {
        return res.status(404).json({
          message: "Student not found"
        });
      }

      const { data: enrollments, error: enrollmentError } =
        await supabase
          .from("event_enrollments")
          .select("*")
          .eq("student_id", student.id)
          .order("event_date", {
            ascending: false
          });

      if (enrollmentError) throw enrollmentError;

      const studentInfo = {
        ...mapStudent(student),
        registerNumber: student.register_number,
        qrToken: student.qr_token
      };

      const events = enrollments.map(mapEnrollment);

      res.json({
        ...studentInfo,
        student: studentInfo,
        events
      });

    } catch (error) {
      sendError(res, error);
    }
  }
);

// =========================
// FEEDBACK SUBMISSION
// =========================

app.post("/feedback", async (req, res) => {
  try {
    const {
      name,
      registerNumber,
      message
    } = req.body;

    if (!name || !message) {
      return res.status(400).json({
        message: "Name and message are required"
      });
    }

    const { data, error } = await supabase
      .from("feedback")
      .insert({
        student_name: name.trim(),
        register_number: registerNumber || null,
        message: message.trim()
      })
      .select()
      .single();

    if (error) throw error;

    res.json({
      success: true,
      message: "Feedback submitted successfully",
      data
    });

  } catch (error) {
    sendError(res, error);
  }
});

// =========================
// ANALYTICS TRACKING PLACEHOLDER
// =========================

app.post("/api/analytics/track", (req, res) => {
  // Page-view database storage is not configured yet.
  res.json({
    success: true,
    tracked: false
  });
});

// =========================
// STATIC WEBSITE FILES
// =========================

app.use(express.static(ROOT, {
  dotfiles: "deny"
}));

// =========================
// ERROR HANDLER
// =========================

app.use((err, req, res, next) => {
  console.error(err);

  res.status(500).json({
    message: "Internal server error"
  });
});

// =========================
// START SERVER
// =========================

app.listen(PORT, () => {
  console.log(`MI Club server running at http://localhost:${PORT}`);
});
