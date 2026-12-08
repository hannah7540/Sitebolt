import type { MetadataRoute } from "next";

/**
 * Keep the private Owner-Builder portal unlisted (direct-link / QR only).
 * Do NOT use a bare `/owner-builder` prefix — that would also block the public
 * marketing page at `/owner-builder-gate`.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/owner-builder/",
        "/owner-builder/login",
        "/owner-builder/admin",
        "/owner-builder/gate",
      ],
    },
  };
}
