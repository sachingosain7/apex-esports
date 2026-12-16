import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "", changeFrequency: "hourly", priority: 1.0 },
    { path: "/my-tournaments", changeFrequency: "always", priority: 0.9 },
    { path: "/register", changeFrequency: "always", priority: 0.85 },
    { path: "/how-it-works", changeFrequency: "weekly", priority: 0.85 },
    { path: "/download-app", changeFrequency: "weekly", priority: 0.85 },
    { path: "/comms", changeFrequency: "always", priority: 0.8 },
    { path: "/faq", changeFrequency: "weekly", priority: 0.8 },
    { path: "/about-us", changeFrequency: "monthly", priority: 0.75 },
    { path: "/fair-play", changeFrequency: "monthly", priority: 0.75 },
    { path: "/contact-us", changeFrequency: "monthly", priority: 0.75 },
    { path: "/terms-and-conditions", changeFrequency: "monthly", priority: 0.6 },
    { path: "/privacy-policy", changeFrequency: "monthly", priority: 0.6 },
    { path: "/refund-policy", changeFrequency: "monthly", priority: 0.65 },
    { path: "/login", changeFrequency: "monthly", priority: 0.5 },
  ];

  return routes.map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
