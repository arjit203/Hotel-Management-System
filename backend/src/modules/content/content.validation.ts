import { z } from "zod";

/** FAQ edit, shared by the hotel, restaurant and hall admin routes. */
export const updateFaqSchema = z
  .object({
    question: z.string().trim().min(1, "Question cannot be empty.").optional(),
    answer: z.string().trim().min(1, "Answer cannot be empty.").optional(),
    displayOrder: z.number().int().min(0).optional(),
  })
  .refine((faq) => Object.values(faq).some((value) => value !== undefined), {
    message: "Nothing to update.",
  });

export type UpdateFaqInput = z.infer<typeof updateFaqSchema>;
