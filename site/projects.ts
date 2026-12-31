import reader from "../design/content/work/lesswrong-reader/index.json" with { type: "json" };
import inspection from "../design/content/work/home-inspection-app/index.json" with { type: "json" };
import companion from "../design/content/work/carthas-app/index.json" with { type: "json" };

export const projects = [reader, inspection, companion].map(({ slug, status, title }) => {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("Invalid project slug");
  return { slug, title, screen: status === "working" ? "case-study" : "project-preview" } as const;
});
