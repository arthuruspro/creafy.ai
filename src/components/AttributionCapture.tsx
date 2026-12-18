"use client";

import { useLayoutEffect } from "react";
import { captureAttribution } from "../lib/attribution";

export default function AttributionCapture() {
  useLayoutEffect(() => {
    captureAttribution();
  }, []);
  return null;
}
