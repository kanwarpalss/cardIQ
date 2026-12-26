import { readFileSync } from "fs";
import { NextResponse } from "next/server";

// TEMPORARY, never committed: serves the private scratch files to the on-screen check.
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name") ?? "";
  if (process.env.NODE_ENV !== "development" || !/^[a-z-]+$/.test(name)) return NextResponse.json({}, { status: 404 });
  return new NextResponse(readFileSync(`/private/tmp/claude-501/s/539692251915/scratchpad/preview/${name}.json`, "utf8"),
    { headers: { "Content-Type": "application/json" } });
}
