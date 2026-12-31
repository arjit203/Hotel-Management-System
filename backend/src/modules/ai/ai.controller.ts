import { Request, Response, NextFunction } from "express";
import * as aiService from "./ai.service";
import { chatSchema } from "./ai.validation";

export async function chat(req: Request, res: Response, next: NextFunction) {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: parsed.error.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
    });
  }

  try {
    const reply = await aiService.chat(parsed.data);
    res.status(200).json({ success: true, data: { reply } });
  } catch (err) {
    next(err);
  }
}
