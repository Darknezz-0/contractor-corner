import { appIcon } from "@/lib/app-icon";
export const runtime = "nodejs";
export function GET() { return appIcon(180, 0.12); }
