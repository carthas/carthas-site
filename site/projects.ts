import reader from "../design/content/work/lesswrong-reader/index.json" with { type: "json" };
import inspection from "../design/content/work/home-inspection-app/index.json" with { type: "json" };
import companion from "../design/content/work/carthas-app/index.json" with { type: "json" };

interface Summary {
  slug: string;
  name: string;
  order: number;
  status: string;
  title: string;
  description: string;
  problem: string;
  problem_text: string;
  source_url?: string;
}

export interface Study extends Summary {
  ownership: string;
  availability: string;
  numbers?: { value: string; label: string; how: string }[];
  measured_on?: string;
  measured_note?: string;
  limits: string;
  diagram_text: string;
  pictures?: { file: string; file_dark: string; alt: string; caption: string }[];
  decisions: { heading: string; reason: string }[];
  result: string;
  meaning: string;
  stack: string[];
}

export interface Preview extends Summary {
  planned: string[];
  planned_close: string;
}

export function published(records: readonly (Study | Preview)[]) {
  if (!records.length) throw new Error("Work needs at least one project");
  const ordered = [...records].sort((a, b) => a.order - b.order);
  const studies = ordered.filter(project => project.status === "working");
  return ordered.map((project, index) => {
    const { slug, order, status } = project;
    if (!/^[a-z0-9-]+$/.test(slug) || !Number.isInteger(order) || ordered[index - 1]?.order === order) {
      throw new Error(`Invalid project slug or order: ${slug}`);
    }
    if (status === "in-planning") {
      if (!("planned" in project) || "decisions" in project || "numbers" in project || "result" in project || "stack" in project) {
        throw new Error(`Invalid planning preview: ${slug}`);
      }
      return { slug, screen: "project-preview", project } as const;
    }
    if (status !== "working" || !("decisions" in project)) throw new Error(`Invalid project: ${slug}`);
    const { numbers = [], measured_on, measured_note } = project;
    const incomplete = numbers.length
      ? !measured_on || !measured_note?.trim() || numbers.some(n => !n.value?.trim() || !n.label?.trim() || !n.how?.trim())
      : measured_on || measured_note;
    if (incomplete) throw new Error(`Incomplete measurements: ${slug}`);
    const next = studies.length > 1 ? studies[(studies.indexOf(project) + 1) % studies.length] : undefined;
    return { slug, screen: "case-study", project, next } as const;
  });
}

// Publication is explicit: adding a draft beside the records must not create a public route.
export const projects = published([reader, inspection, companion]);
