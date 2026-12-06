import type { MetadataRoute } from "next";

/** Keep Owner-Builder unlisted: direct-link / QR only. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/owner-builder", "/owner-builder/"],
    },
  };
}
