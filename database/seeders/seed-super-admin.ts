// One-time seed script: creates a Super Admin account.
// Run from the backend/ folder (so it resolves mongoose/bcryptjs from there):
//   cd backend
//   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='a long password' \
//     npx ts-node --cwd-mode ../database/seeders/seed-super-admin.ts
//
// There is no default password: a known one on a live site is an open door.
// Any database other than a development one must be named to confirm it:
//     ... seed-super-admin.ts --database 7vachan
//
// NOTE: This script defines its own minimal Admin schema matching
// backend/src/modules/auth/models/admin.model.ts, rather than importing it
// across the package boundary — avoids module-resolution fragility for a
// simple one-time utility script. If the Admin schema changes, keep this in
// sync (it only needs the fields used at signup time).

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.resolve(__dirname, "../../backend/.env") });

import mongoose, { Schema } from "mongoose";
import bcrypt from "bcryptjs";

const adminSchema = new Schema(
  {
    name: String,
    email: { type: String, unique: true, lowercase: true },
    passwordHash: String,
    role: { type: String, enum: ["super_admin", "hotel_manager", "restaurant_manager", "hall_manager"] },
    branchId: { type: Schema.Types.ObjectId, default: null },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Admin = mongoose.models.Admin || mongoose.model("Admin", adminSchema);

async function seedSuperAdmin() {
  const email = (process.env.SEED_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || "";
  const name = process.env.SEED_ADMIN_NAME || "Super Admin";

  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/vachan_dev";
  if (!email.includes("@")) throw new Error("Set SEED_ADMIN_EMAIL to the new admin's email address.");
  if (password.length < 12 || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error("Set SEED_ADMIN_PASSWORD: at least 12 characters, with a capital letter and a number.");
  }

  await mongoose.connect(uri);
  const database = mongoose.connection.name;
  const flag = process.argv.indexOf("--database");
  const confirmed = flag !== -1 && process.argv[flag + 1] === database;
  if (!/_dev$/.test(database) && !confirmed) {
    throw new Error(`This would write to "${database}". Add --database ${database} if that is what you want.`);
  }
  console.log(`Connected to ${database}.`);

  const existing = await Admin.findOne({ email });
  if (existing) {
    console.log(`Admin with email ${email} already exists. Skipping.`);
    await mongoose.disconnect();
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await Admin.create({
    name,
    email,
    passwordHash,
    role: "super_admin",
    branchId: null,
    isActive: true,
  });

  console.log("✅ Super Admin created:");
  console.log(`   Email: ${email}`);
  console.log("   Password: the one you set in SEED_ADMIN_PASSWORD.");

  await mongoose.disconnect();
}

seedSuperAdmin().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
