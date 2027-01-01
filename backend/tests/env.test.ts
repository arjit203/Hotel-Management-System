/** Start-up checks on the environment. Run from backend/:  npm test */
import { checkEnv, databaseName } from "../src/config/env";

const production = {
  NODE_ENV: "production",
  MONGODB_URI: "mongodb+srv://user:top-secret@cluster0.example.net/7vachan?appName=x",
  JWT_SECRET: "a",
  ADMIN_JWT_SECRET: "b",
  FRONTEND_URL: "https://site.example",
  ADMIN_PANEL_URL: "https://admin.example",
  TRUST_PROXY_HOPS: "2",
  GEMINI_API_KEY: "k",
};

test.each([
  ["mongodb+srv://u:p@host.net/7vachan?x=1", "7vachan"],
  ["mongodb://localhost:27017/vachan_dev", "vachan_dev"],
  ["mongodb://a:1,b:2/shop", "shop"],
  ["mongodb+srv://u:p@host.net/?x=1", ""],
  ["mongodb+srv://u:p@host.net", ""],
])("database name of %s", (uri, name) => expect(databaseName(uri)).toBe(name));

test("a complete production environment passes", () => {
  expect(checkEnv(production)).toEqual({ errors: [], warnings: [] });
});

test.each(["MONGODB_URI", "JWT_SECRET", "ADMIN_JWT_SECRET", "FRONTEND_URL", "ADMIN_PANEL_URL"])(
  "production needs %s",
  (name) => {
    for (const value of [undefined, "", "  "]) {
      const { errors } = checkEnv({ ...production, [name]: value });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(name);
    }
  }
);

test.each([
  ["MONGODB_URI", "mongodb+srv://u:top-secret@h.net/7vachan_dev"],
  ["MONGODB_URI", "mongodb+srv://u:top-secret@h.net/"],
  ["FRONTEND_URL", "site.example"],
  ["TRUST_PROXY_HOPS", "true"],
])("production refuses %s=%s, without printing it", (name, value) => {
  const { errors } = checkEnv({ ...production, [name]: value });
  expect(errors).toHaveLength(1);
  expect(errors[0]).not.toContain("top-secret");
});

test("missing optional settings only warn", () => {
  const { errors, warnings } = checkEnv({ ...production, TRUST_PROXY_HOPS: "", GEMINI_API_KEY: "" });
  expect(errors).toEqual([]);
  expect(warnings).toHaveLength(2);
});

test("local development only needs the JWT secrets", () => {
  expect(checkEnv({ JWT_SECRET: "a", ADMIN_JWT_SECRET: "b" })).toEqual({ errors: [], warnings: [] });
  expect(checkEnv({}).errors).toHaveLength(2);
});
