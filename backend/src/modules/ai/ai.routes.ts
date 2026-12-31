import { Router } from "express";
import * as aiController from "./ai.controller";
import { aiChatLimiter } from "../../middlewares/rateLimit.middleware";

// PUBLIC  →  mounted at /api/v1/ai. No login: guests can use the concierge.
export const publicAiRouter = Router();

publicAiRouter.post("/chat", aiChatLimiter, aiController.chat);
