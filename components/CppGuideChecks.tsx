"use client";
import { useEffect } from "react";

// Weekly routine checkboxes on the CPP Home guidebook: ticks are kept in this browser only.
const KEY = "cpp-guide-checks";
export function CppGuideChecks() {
  useEffect(() => {
    const root = document.getElementById("rt");
    const reset = document.getElementById("reset");
    if (!root) return;
    let saved: Record<string, boolean> = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { saved = {}; }
    const boxes = [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    for (const b of boxes) b.checked = Boolean(saved[b.id]);
    const store = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ } };
    const onChange = (e: Event) => { const t = e.target as HTMLInputElement; if (t.id) { saved[t.id] = t.checked; store(); } };
    const onReset = () => { saved = {}; store(); for (const b of boxes) b.checked = false; };
    root.addEventListener("change", onChange);
    reset?.addEventListener("click", onReset);
    return () => { root.removeEventListener("change", onChange); reset?.removeEventListener("click", onReset); };
  }, []);
  return null;
}
