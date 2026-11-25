"use client";

import { useEffect } from "react";

import { watchLocalModels } from "@/lib/models/local-models";

/** In NeuralGTR Desktop: running local models appear in the model picker (lib/models/local-models.ts). */
export function useLocalModels(): void {
  useEffect(() => watchLocalModels(), []);
}
