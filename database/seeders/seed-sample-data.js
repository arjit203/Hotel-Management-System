/**
 * Applies or removes the temporary sample business data (sample-business-data.js).
 *
 *   cd backend && npm run build
 *   node ../database/seeders/seed-sample-data.js apply  <backup-folder>
 *   node ../database/seeders/seed-sample-data.js status <backup-folder>
 *   node ../database/seeders/seed-sample-data.js remove <backup-folder>
 *
 * Runs only on the database named `7vachan_dev`. `apply` first saves the original of
 * every record it changes to <backup-folder>/manifest.json (keep it outside the repo).
 * `remove` puts those originals back and deletes what was added, but leaves alone any
 * record edited since, so real details typed into the admin panel are never lost.
 */
const fs = require("fs");
const path = require("path");

const BACKEND = path.resolve(__dirname, "../../backend");
process.chdir(BACKEND);
const load = (file) => require(path.join(BACKEND, file));
load("../node_modules/dotenv").config();

const mongoose = load("../node_modules/mongoose");
const { EJSON } = load("../node_modules/bson");
const connectDB = load("dist/config/db.js").default;
const hotels = load("dist/modules/hotel/hotel.service.js");
const hotelRules = load("dist/modules/hotel/hotel.validation.js");
const restaurants = load("dist/modules/restaurant/restaurant.service.js");
const restaurantRules = load("dist/modules/restaurant/restaurant.validation.js");
const halls = load("dist/modules/hall/hall.service.js");
const hallRules = load("dist/modules/hall/hall.validation.js");
const content = load("dist/modules/content/content.service.js");
const settings = load("dist/modules/settings/settings.service.js");
const SAMPLE = require("./sample-business-data.js");

const [action, folder] = process.argv.slice(2);
const col = (name) => mongoose.connection.db.collection(name);

async function apply(file) {
  if (fs.existsSync(file)) throw new Error(`${file} exists: the sample data is already applied. Run "remove" first.`);
  const manifest = { appliedAt: new Date(), changed: [], created: [] };
  // Written after every step, so an interrupted run can still be undone.
  const save = () => fs.writeFileSync(file, EJSON.stringify(manifest, null, 2, { relaxed: false }));

  async function change(collection, filter, write) {
    const before = await col(collection).findOne(filter);
    if (!before) throw new Error(`${collection}: nothing matches ${JSON.stringify(filter)}`);
    const entry = { collection, before };
    manifest.changed.push(entry);
    save();
    await write(String(before._id));
    entry.after = await col(collection).findOne({ _id: before._id });
    save();
  }
  async function create(collection, write) {
    const doc = await write();
    const entry = { collection, id: doc._id };
    manifest.created.push(entry);
    save();
    return { doc, done: async () => { entry.after = await col(collection).findOne({ _id: doc._id }); save(); } };
  }
  async function addFaqs(applicableTo, ownerId, faqs) {
    let order = await col("faqs").countDocuments({ applicableTo, ownerId: new mongoose.Types.ObjectId(ownerId) });
    for (const [question, answer] of faqs) {
      const { done } = await create("faqs", () => content.createFaq({ applicableTo, ownerId, question, answer, displayOrder: order++ }));
      await done();
    }
  }

  // Hotel
  const hotel = await hotels.getHotelBySlug(SAMPLE.hotel.slug);
  const hotelId = String(hotel._id);
  await change("hotels", { _id: hotel._id }, (id) => hotels.updateHotel(id, hotelRules.updateHotelSchema.parse(SAMPLE.hotel.values)));
  for (const [slug, values] of Object.entries(SAMPLE.hotel.rooms)) {
    await change("rooms", { hotelId: hotel._id, slug }, (id) => hotels.updateRoom(id, hotelRules.updateRoomSchema.parse(values)));
  }
  await addFaqs("hotel", hotelId, SAMPLE.hotel.faqs);

  // Restaurant
  const restaurant = await restaurants.getRestaurantBySlug(SAMPLE.restaurant.slug);
  const restaurantId = String(restaurant._id);
  await change("restaurants", { _id: restaurant._id }, (id) =>
    restaurants.updateRestaurant(id, restaurantRules.updateRestaurantSchema.parse(SAMPLE.restaurant.values))
  );
  for (const { items, ...category } of SAMPLE.restaurant.categories) {
    const made = await create("menucategories", () =>
      restaurants.createMenuCategory(restaurantId, restaurantRules.createMenuCategorySchema.parse(category))
    );
    await made.done();
    for (const item of items) {
      const dish = await create("menuitems", () =>
        restaurants.createMenuItem(restaurantId, restaurantRules.createMenuItemSchema.parse({ ...item, categoryId: String(made.doc._id) }))
      );
      await dish.done();
    }
  }
  await addFaqs("restaurant", restaurantId, SAMPLE.restaurant.faqs);

  // Marriage hall
  const hall = await halls.getHallBySlug(SAMPLE.hall.slug);
  const hallId = String(hall._id);
  await change("halls", { _id: hall._id }, (id) => halls.updateHall(id, hallRules.updateHallSchema.parse(SAMPLE.hall.values)));
  for (const [slug, values] of Object.entries(SAMPLE.hall.packages)) {
    const update = (id) => halls.updatePackage(id, hallRules.updateHallPackageSchema.parse(values));
    if (await col("hallpackages").findOne({ hallId: hall._id, slug })) {
      await change("hallpackages", { hallId: hall._id, slug }, update);
    } else {
      const made = await create("hallpackages", () =>
        halls.createPackage(hallId, hallRules.createHallPackageSchema.parse({ ...values, slug }))
      );
      await update(String(made.doc._id)); // `isActive` can only be set on update
      await made.done();
    }
  }
  for (const [question, answer] of Object.entries(SAMPLE.hall.rewordFaqs)) {
    await change("faqs", { applicableTo: "hall", ownerId: hall._id, question }, (id) => content.updateFaq("hall", id, { answer }));
  }
  await addFaqs("hall", hallId, SAMPLE.hall.faqs);

  // Policies
  const savePolicies = () => settings.updateCategory("legal", SAMPLE.legal);
  if (await col("settings").findOne({ category: "legal" })) {
    await change("settings", { category: "legal" }, savePolicies);
  } else {
    const made = await create("settings", async () => {
      await savePolicies();
      return col("settings").findOne({ category: "legal" });
    });
    await made.done();
  }

  console.log(`Applied: ${manifest.changed.length} records changed, ${manifest.created.length} added.`);
  console.log(`Originals saved in ${file}`);
}

/** Every record the sample data touched, with whether someone has edited it since. */
async function inspect(manifest) {
  const entries = [
    ...manifest.changed.map((entry) => ({ ...entry, id: entry.before._id })),
    ...manifest.created,
  ];
  return Promise.all(
    entries.map(async (entry) => {
      const now = await col(entry.collection).findOne({ _id: entry.id });
      const edited = Boolean(now && entry.after && EJSON.stringify(now) !== EJSON.stringify(entry.after));
      return { ...entry, now, edited };
    })
  );
}
const label = (doc) => doc.name || doc.question || doc.category;

async function status(manifest) {
  for (const { collection, before, now, edited } of await inspect(manifest)) {
    const state = !now ? "deleted" : edited ? "EDITED since (real data?)" : before ? "sample (was changed)" : "sample (was added)";
    console.log(`${collection.padEnd(15)} ${state.padEnd(26)} ${label(now || before || {}) || ""}`);
  }
}

async function remove(manifest, file) {
  let kept = 0;
  // Newest first, so dishes go before their category.
  for (const { collection, before, id, now, edited } of (await inspect(manifest)).reverse()) {
    if (edited) {
      kept += 1;
      console.log(`Kept, edited since: ${collection} ${label(now)}`);
    } else if (before) await col(collection).replaceOne({ _id: id }, before, { upsert: true });
    else await col(collection).deleteOne({ _id: id });
  }
  fs.renameSync(file, file.replace(/\.json$/, `-removed-${Date.now()}.json`));
  console.log(`Removed. ${kept} edited record(s) kept as they are.`);
}

(async () => {
  if (!["apply", "status", "remove"].includes(action) || !folder) {
    throw new Error("Usage: node seed-sample-data.js apply|status|remove <backup-folder>");
  }
  await connectDB();
  const name = mongoose.connection.db.databaseName;
  if (name !== "7vachan_dev") throw new Error(`Refusing to run on "${name}". Only 7vachan_dev is allowed.`);

  const file = path.join(path.resolve(folder), "manifest.json");
  if (action === "apply") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await apply(file);
  } else {
    const manifest = EJSON.parse(fs.readFileSync(file, "utf8"), { relaxed: false });
    await (action === "status" ? status(manifest) : remove(manifest, file));
  }
  process.exit(0);
})().catch((err) => {
  console.error("Stopped:", err.message);
  process.exit(1);
});
