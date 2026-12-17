import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import path from "node:path";

// App icon generated from the brand mark so no binary assets need to
// live in the repo. Dark background matches the app theme.
export async function appIcon(size: number, padRatio: number) {
  const mark = await readFile(path.join(process.cwd(), "public", "logo-mark.jpg"));
  const src = `data:image/jpeg;base64,${mark.toString("base64")}`;
  const w = Math.round(size * (1 - 2 * padRatio));
  const h = Math.round((w * 413) / 800);
  return new ImageResponse(
    (
      <div
        style={{
          width: size,
          height: size,
          background: "#070707",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} width={w} height={h} alt="" />
      </div>
    ),
    { width: size, height: size },
  );
}
