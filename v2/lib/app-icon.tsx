import { ImageResponse } from "next/og";

// App icon generated from the brand mark so no binary assets need to
// live in the repo. Dark background matches the app theme.
export async function appIcon(size: number, padRatio: number) {
  // public/ files aren't in the serverless bundle; fetch the mark
  // from our own origin instead.
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "https://fieldndesk.com";
  const src = `${origin}/logo-mark.jpg`;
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
