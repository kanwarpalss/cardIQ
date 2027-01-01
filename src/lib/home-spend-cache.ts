"use client";

import { useEffect, useState } from "react";
import { homeMonthStart, type HomeSpend } from "./home-spend";
import { createCachedResource, type CachedResource } from "./resource-cache";

let current: { monthStart: string; resource: CachedResource<HomeSpend> } | undefined;

function getResource(monthStart: string) {
  if (current?.monthStart !== monthStart) {
    const endpoint = `/api/transactions/month?start=${encodeURIComponent(monthStart)}`;
    current = { monthStart, resource: createCachedResource<HomeSpend>(endpoint, "home-spend", { persist: false, keepOnError: true }) };
  }
  return current.resource;
}

export function useHomeSpend() {
  const [monthStart, setMonthStart] = useState(homeMonthStart);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function checkMonth() {
      const now = new Date();
      setMonthStart(homeMonthStart(now));
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      clearTimeout(timer);
      timer = setTimeout(checkMonth, nextDay.getTime() - now.getTime());
    }
    checkMonth();
    window.addEventListener("focus", checkMonth);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", checkMonth);
    };
  }, []);
  const resource = getResource(monthStart);
  return { ...resource.useResource(), retry: resource.refresh };
}

export function invalidateHomeSpend(): void {
  void current?.resource.invalidate();
}
