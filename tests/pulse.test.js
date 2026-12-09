import { beforeAll, expect, test } from "@jest/globals";
import request from "supertest";
import app from "../server.js";

const email = `pulseworks-${Date.now()}-${Math.random()
  .toString(16)
  .slice(2)}@example.com`;
let token;

beforeAll(async () => {
  const registerResponse = await request(app)
    .post("/api/auth/register")
    .send({ name: "PulseWorks Tester", email, password: "secure-pass-123" });

  expect(registerResponse.statusCode).toBe(201);
  const loginResponse = await request(app)
    .post("/api/auth/login")
    .send({ email, password: "secure-pass-123" });

  expect(loginResponse.statusCode).toBe(200);
  token = loginResponse.body.token;
});

test("registers an account and rejects invalid or duplicate registrations", async () => {
  const registrationEmail = `new-${Date.now()}@example.com`;
  const validResponse = await request(app)
    .post("/api/auth/register")
    .send({
      name: "New User",
      email: registrationEmail,
      password: "valid-password",
    });

  expect(validResponse.statusCode).toBe(201);
  expect(validResponse.body.user).toEqual({
    id: expect.any(Number),
    name: "New User",
    email: registrationEmail,
  });
  expect(validResponse.body.user).not.toHaveProperty("passwordHash");

  const invalidResponse = await request(app)
    .post("/api/auth/register")
    .send({ name: "Missing details", email: "not-an-email", password: "short" });
  const duplicateResponse = await request(app)
    .post("/api/auth/register")
    .send({
      name: "Duplicate User",
      email: registrationEmail,
      password: "valid-password",
    });

  expect(invalidResponse.statusCode).toBe(400);
  expect(duplicateResponse.statusCode).toBe(409);
});

test("logs in with valid credentials and rejects invalid credentials", async () => {
  const validResponse = await request(app)
    .post("/api/auth/login")
    .send({ email, password: "secure-pass-123" });
  const invalidResponse = await request(app)
    .post("/api/auth/login")
    .send({ email, password: "wrong-password" });
  const missingResponse = await request(app)
    .post("/api/auth/login")
    .send({ email });

  expect(validResponse.statusCode).toBe(200);
  expect(validResponse.body.token).toEqual(expect.any(String));
  expect(validResponse.body.user.email).toBe(email);
  expect(invalidResponse.statusCode).toBe(401);
  expect(missingResponse.statusCode).toBe(400);
});

test("returns the authenticated user's dashboard and rejects unauthenticated requests", async () => {
  const validResponse = await request(app)
    .get("/api/dashboard")
    .set("Authorization", `Bearer ${token}`);
  const unauthenticatedResponse = await request(app).get("/api/dashboard");
  const invalidTokenResponse = await request(app)
    .get("/api/dashboard")
    .set("Authorization", "Bearer invalid-token");

  expect(validResponse.statusCode).toBe(200);
  expect(validResponse.body.user).toEqual({
    id: expect.any(Number),
    name: "PulseWorks Tester",
    email,
  });
  expect(validResponse.body.summary.registeredUsers).toBeGreaterThan(0);
  expect(unauthenticatedResponse.statusCode).toBe(401);
  expect(invalidTokenResponse.statusCode).toBe(401);
});

test("returns analytics metrics and rejects unauthenticated requests", async () => {
  const validResponse = await request(app)
    .get("/api/analytics")
    .set("Authorization", `Bearer ${token}`);
  const invalidResponse = await request(app).get("/api/analytics");

  expect(validResponse.statusCode).toBe(200);
  expect(validResponse.body.metrics.registeredUsers).toBeGreaterThan(0);
  expect(validResponse.body.metrics.activeSessions).toBeGreaterThan(0);
  expect(invalidResponse.statusCode).toBe(401);
});
