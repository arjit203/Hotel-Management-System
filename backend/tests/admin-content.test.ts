/**
 * Admin content routes: FAQ editing, package activation, clearing optional fields, roles.
 *
 * Requests go over HTTP through the real routers, JWT check, role check and Zod
 * schemas. Only the database models are mocked.
 *
 * Run from backend/:  npx jest --preset ts-jest
 */
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { adminHallRouter } from "../src/modules/hall/hall.routes";
import { adminHotelRouter } from "../src/modules/hotel/hotel.routes";
import { adminRestaurantRouter } from "../src/modules/restaurant/restaurant.routes";
import { errorHandler } from "../src/middlewares/error.middleware";
import { Admin } from "../src/modules/auth/models/admin.model";
import { Faq } from "../src/modules/content/models/faq.model";
import { Hall } from "../src/modules/hall/models/hall.model";
import { Hotel } from "../src/modules/hotel/models/hotel.model";
import { Restaurant } from "../src/modules/restaurant/models/restaurant.model";
import { HallPackage } from "../src/modules/hall/models/hallPackage.model";
import { signJwt } from "../src/utils/token.util";

jest.mock("../src/modules/audit/audit.service");

const ID = "64a1f9c9e1b2c3d4e5f60001";
const OTHER_ID = "64a1f9c9e1b2c3d4e5f60002";
let server: Server;
let base: string;

beforeAll(async () => {
  process.env.JWT_SECRET = "user-test-secret";
  process.env.ADMIN_JWT_SECRET = "admin-test-secret";
  const app = express();
  app.use(express.json());
  app.use("/admin/halls", adminHallRouter);
  app.use("/admin/hotels", adminHotelRouter);
  app.use("/admin/restaurants", adminRestaurantRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/admin`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => jest.restoreAllMocks());

/** `role: null` sends no token. */
async function call(role: string | null, method: string, path: string, body?: unknown) {
  if (role) {
    jest.spyOn(Admin, "findById").mockReturnValue({
      select: async () => ({ role, isActive: true, tokenVersion: 0, name: "T", email: "t@example.com" }),
    } as never);
  }
  const res = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(role ? { Authorization: `Bearer ${signJwt({ id: ID, role, actorType: "admin" } as never)}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe("FAQ update", () => {
  const VERTICALS = [
    ["halls", "hall", "hall_manager"],
    ["hotels", "hotel", "hotel_manager"],
    ["restaurants", "restaurant", "restaurant_manager"],
  ];

  test.each(VERTICALS)("%s: role access", async (path, vertical, manager) => {
    const update = jest.spyOn(Faq, "findOneAndUpdate").mockResolvedValue({ question: "Q", answer: "A" } as never);
    const send = (role: string | null) => call(role, "PUT", `/${path}/faqs/${ID}`, { answer: "A" });

    expect((await send(null)).status).toBe(401);
    for (const [, , other] of VERTICALS.filter((v) => v[2] !== manager)) {
      expect((await send(other)).status).toBe(403);
    }
    expect(update).not.toHaveBeenCalled();

    expect((await send(manager)).status).toBe(200);
    expect((await send("super_admin")).status).toBe(200);
    // The business is part of the filter, so another one's FAQ id finds nothing.
    expect(update.mock.calls[0][0]).toEqual({ _id: ID, applicableTo: vertical });
  });

  test("only question, answer and order can be written", async () => {
    const update = jest.spyOn(Faq, "findOneAndUpdate").mockResolvedValue({} as never);
    await call("hall_manager", "PUT", `/halls/faqs/${ID}`, {
      question: "  New?  ",
      applicableTo: "hotel",
      ownerId: OTHER_ID,
      isActive: false,
    });
    expect(update.mock.calls[0][1]).toEqual({ $set: { question: "New?" } });
  });

  test.each([[{}], [{ question: "" }], [{ answer: "   " }], [{ answer: { $ne: 1 } }], [{ displayOrder: -1 }]])(
    "rejects %j",
    async (body) => {
      const update = jest.spyOn(Faq, "findOneAndUpdate");
      expect((await call("hall_manager", "PUT", `/halls/faqs/${ID}`, body)).status).toBe(400);
      expect(update).not.toHaveBeenCalled();
    }
  );

  test("unknown or malformed id is 404", async () => {
    jest.spyOn(Faq, "findOneAndUpdate").mockResolvedValue(null);
    expect((await call("hall_manager", "PUT", `/halls/faqs/${ID}`, { answer: "A" })).status).toBe(404);
    expect((await call("hall_manager", "PUT", "/halls/faqs/nope", { answer: "A" })).status).toBe(404);
  });
});

describe("hall packages", () => {
  const saved = {
    _id: ID,
    hallId: OTHER_ID,
    name: "Royal",
    slug: "royal",
    isActive: false,
    suitableForMinGuests: 800,
    suitableForMaxGuests: 1200,
  };
  const put = (body: unknown, role = "hall_manager") => call(role, "PUT", `/halls/packages/${ID}`, body);
  let update: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(HallPackage, "findById").mockResolvedValue(saved as never);
    jest.spyOn(HallPackage, "findOne").mockResolvedValue(null);
    update = jest.spyOn(HallPackage, "findByIdAndUpdate").mockResolvedValue(saved as never);
  });

  test("can be deactivated and reactivated", async () => {
    for (const isActive of [false, true]) {
      expect((await put({ isActive })).status).toBe(200);
      expect(update).toHaveBeenLastCalledWith(ID, { $set: { isActive } }, { new: true });
    }
    expect((await put({ isActive: "yes" })).status).toBe(400);
  });

  test("other managers cannot change or list packages", async () => {
    for (const role of ["hotel_manager", "restaurant_manager"]) {
      expect((await put({ isActive: true }, role)).status).toBe(403);
      expect((await call(role, "GET", `/halls/${OTHER_ID}/packages`)).status).toBe(403);
    }
    expect((await call(null, "GET", `/halls/${OTHER_ID}/packages`)).status).toBe(401);
    expect(update).not.toHaveBeenCalled();
  });

  test("the admin list includes inactive packages", async () => {
    jest.spyOn(Hall, "findById").mockResolvedValue({ _id: OTHER_ID, isActive: true } as never);
    const find = jest.spyOn(HallPackage, "find").mockReturnValue({ sort: async () => [saved] } as never);
    const res = await call("hall_manager", "GET", `/halls/${OTHER_ID}/packages`);
    expect(res.body).toEqual({ success: true, data: [saved] });
    expect(find).toHaveBeenCalledWith({ hallId: OTHER_ID });
  });

  test("a guest range is checked against the saved values", async () => {
    expect((await put({ suitableForMaxGuests: 700 })).status).toBe(400);
    expect((await put({ suitableForMinGuests: 1300 })).status).toBe(400);
    expect((await put({ suitableForMaxGuests: 1000 })).status).toBe(200);
    expect((await put({ suitableForMinGuests: null, suitableForMaxGuests: 100 })).status).toBe(200);
    expect(update).toHaveBeenLastCalledWith(
      ID,
      { $set: { suitableForMaxGuests: 100 }, $unset: { suitableForMinGuests: 1 } },
      { new: true }
    );
  });

  test("a slug held by an inactive package gives a helpful 409, on create and on update", async () => {
    jest.spyOn(Hall, "findById").mockResolvedValue({ _id: OTHER_ID, isActive: true } as never);
    jest.spyOn(HallPackage, "findOne").mockResolvedValue({ name: "Gold", isActive: false } as never);
    const create = jest.spyOn(HallPackage, "create");
    const created = await call("hall_manager", "POST", `/halls/${OTHER_ID}/packages`, {
      name: "Gold again",
      slug: "gold",
      description: "Long enough text",
    });
    for (const res of [created, await put({ slug: "gold" })]) {
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/inactive package "Gold".*Reactivate/);
    }
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    // Saving the form with its own slug is not a clash.
    expect((await put({ slug: "royal" })).status).toBe(200);
  });
});

describe("clearing hall fields", () => {
  const put = (body: unknown, role = "hall_manager") => call(role, "PUT", `/halls/${ID}`, body);
  let update: jest.SpyInstance;
  beforeEach(() => {
    update = jest.spyOn(Hall, "findByIdAndUpdate").mockResolvedValue({ _id: ID } as never);
  });

  test("null removes an optional field, 0 is kept, a missing field is untouched", async () => {
    expect((await put({ parkingCapacity: null, guestRooms: 0, name: "Hall" })).status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      ID,
      { $set: { guestRooms: 0, name: "Hall" }, $unset: { parkingCapacity: 1 } },
      { new: true }
    );
  });

  test.each([
    [{ seatedCapacity: null }],
    [{ floatingCapacity: null }],
    [{ description: null }],
    [{ address: "" }],
    [{ parkingCapacity: "" }],
    [{ guestRooms: -1 }],
    [{ floatingCapacity: 10.5 }],
    [{ spaces: [{ label: "", seated: 1, floating: 1 }] }],
  ])("rejects %j", async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  test("other managers are refused", async () => {
    expect((await put({ guestRooms: null }, "hotel_manager")).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("clearing hotel fields", () => {
  const put = (body: unknown, role = "hotel_manager") => call(role, "PUT", `/hotels/${ID}`, body);
  let update: jest.SpyInstance;
  beforeEach(() => {
    update = jest.spyOn(Hotel, "findByIdAndUpdate").mockResolvedValue({ _id: ID } as never);
  });

  test("null removes SEO text, and the other fields are untouched", async () => {
    expect((await put({ metaTitle: null, name: "Hotel" })).status).toBe(200);
    expect(update).toHaveBeenCalledWith(ID, { $set: { name: "Hotel" }, $unset: { metaTitle: 1 } }, { new: true });
  });

  test("a cleared star rating is stored as null, so the schema default cannot return", async () => {
    expect((await put({ starRating: null })).status).toBe(200);
    expect(update).toHaveBeenCalledWith(ID, { $set: { starRating: null } }, { new: true });
    expect(Hotel.hydrate({ _id: ID, starRating: null }).starRating).toBeNull();
    expect(Hotel.hydrate({ _id: ID }).starRating).toBe(3); // why it is not simply removed
  });

  test.each([[{ starRating: 0 }], [{ starRating: 6 }], [{ starRating: "" }], [{ contactPhone: null }], [{ checkInTime: null }]])(
    "rejects %j",
    async (body) => {
      expect((await put(body)).status).toBe(400);
      expect(update).not.toHaveBeenCalled();
    }
  );

  test("other managers are refused", async () => {
    expect((await put({ starRating: null }, "restaurant_manager")).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("clearing restaurant fields", () => {
  const put = (body: unknown, role = "restaurant_manager") => call(role, "PUT", `/restaurants/${ID}`, body);
  let update: jest.SpyInstance;
  beforeEach(() => {
    update = jest.spyOn(Restaurant, "findByIdAndUpdate").mockResolvedValue({ _id: ID } as never);
  });

  test("null removes the field, 0 is kept, a missing field is untouched", async () => {
    expect((await put({ whatsappNumber: null, metaDescription: null, averageCostForTwo: 0 })).status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      ID,
      { $set: { averageCostForTwo: 0 }, $unset: { whatsappNumber: 1, metaDescription: 1 } },
      { new: true }
    );
    expect((await put({ averageCostForTwo: null })).status).toBe(200);
    expect(update).toHaveBeenLastCalledWith(ID, { $set: {}, $unset: { averageCostForTwo: 1 } }, { new: true });
  });

  test.each([[{ whatsappNumber: "" }], [{ averageCostForTwo: -1 }], [{ name: null }], [{ maxPartySize: null }]])(
    "rejects %j",
    async (body) => {
      expect((await put(body)).status).toBe(400);
      expect(update).not.toHaveBeenCalled();
    }
  );

  test("other managers are refused", async () => {
    expect((await put({ whatsappNumber: null }, "hotel_manager")).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
});
