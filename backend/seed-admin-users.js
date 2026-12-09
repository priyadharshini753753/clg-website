
const crypto = require("crypto");
const supabase = require("./db");

function hashPassword(password) {
  return crypto
    .createHash("sha256")
    .update(password)
    .digest("hex");
}

async function seedAdmins() {
  const admins = [
    { username: "admin1", password: "cs123-club" },
    { username: "admin2", password: "miclub-123" }
  ];

  for (const admin of admins) {
    const passwordHash = hashPassword(admin.password);

    const { error } = await supabase
      .from("admin_users")
      .upsert(
        {
          username: admin.username,
          password_hash: passwordHash,
          role: "admin"
        },
        { onConflict: "username" }
      );

    if (error) {
      console.error(`Error creating ${admin.username}:`, error.message);
    } else {
      console.log(`Admin '${admin.username}' ready`);
    }
  }

  process.exit(0);
}

seedAdmins().catch((error) => {
  console.error(error);
  process.exit(1);
});
