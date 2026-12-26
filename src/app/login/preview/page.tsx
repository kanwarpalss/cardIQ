"use client";

// TEMPORARY, never committed: the real app with its data calls answered from scratch files. Nothing is written anywhere.
import { useEffect, useState } from "react";
import Home from "@/app/page";

export default function Preview() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const real = window.fetch.bind(window);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
      const file = (name: string) => real(`/login/preview/data?name=${name}`);
      if (url.pathname === "/api/cards/statement-spend") {
        if (location.hash === "#fail") return json({ error: "Couldn't read statement dates from Gmail. Please retry." }, 503);
        await new Promise((r) => setTimeout(r, 600));
        return file(url.searchParams.has("day") ? "statement-spend-typed" : "statement-spend");
      }
      if (url.pathname === "/api/cards/year-spend") return file("year-spend");
      if (url.pathname === "/api/transactions/all") return file("transactions");
      if (url.pathname.startsWith("/api/")) return json({ error: "not in this preview" }, 503);
      if (url.hostname.endsWith("supabase.co")) return json([]);
      return real(input, init);
    };
    setReady(true);
  }, []);
  return ready ? <Home /> : null;
}
