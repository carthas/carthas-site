import profile from "./data/generated/profile.json" with { type: "json" };
import { changed, projectRecord } from "./changed.ts";
import type { Screen } from "./elements.ts";
import { icons } from "./files.ts";
import { link, siteOrigin } from "./link.ts";
import { projects } from "./projects.ts";
import { words } from "./words.ts";

const home = siteOrigin + "/";
const id = (path: string, name: string) => `${siteOrigin}${path}#${name}`;
const organization = {
  "@type": "Organization", "@id": id("/", "organization"),
  name: profile.name, url: home, logo: link(siteOrigin + icons.logo), email: profile.email,
};
const person = {
  "@type": "Person", "@id": id("/about/", "person"), name: words("about.name"), url: siteOrigin + "/about/",
  sameAs: [link(profile.github_url), link(profile.linkedin_url)], worksFor: organization,
};

/** What the page tells a search engine about itself, or nothing. A search engine reads each page on its own. */
function records(screen: Screen, path: string): object[] {
  if (screen === "home") {
    return [organization, {
      "@type": "WebSite", "@id": id("/", "website"), name: profile.name, url: home,
      inLanguage: "en-US", publisher: { "@id": organization["@id"] },
    }];
  }
  if (screen === "about") return [person];
  if (screen !== "case-study") return [];
  const entry = projects.find(({ slug }) => path === `/work/${slug}/`);
  if (!entry) throw new Error(`Unknown case study: ${path}`);
  const { slug, project: { title, description, name } } = entry;
  return [{
    "@type": "Article", headline: title, description, url: siteOrigin + path, inLanguage: "en-US",
    image: link(siteOrigin + icons.share), dateModified: changed([projectRecord(slug)]),
    author: person, publisher: organization,
  }, {
    "@type": "BreadcrumbList",
    itemListElement: [[words("common.menu-work"), "/work/"], [name, path]].map(([label, item], index) =>
      ({ "@type": "ListItem", position: index + 1, name: label, item: siteOrigin + item })),
  }];
}

export function structured(screen: Screen, path: string) {
  const graph = records(screen, path);
  // A record's own words could otherwise close the script element.
  return graph.length
    ? JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c")
    : undefined;
}
