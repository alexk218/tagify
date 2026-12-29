import { describe, expect, it } from "vitest";
import { createEmptyTaxonomy } from "@/utils/tagTaxonomy";
import type { TagTaxonomy } from "@/types/tagData";
import { preserveLocalTaxonomyMetadata } from "../PreserveLocalTaxonomyMetadata";

function withTag(tag: TagTaxonomy["tagsById"][string]): TagTaxonomy {
  const taxonomy = createEmptyTaxonomy();
  taxonomy.tagsById[tag.id] = tag;
  return taxonomy;
}

describe("preserveLocalTaxonomyMetadata", () => {
  it("keeps the pasted terms a tag remembers through a cloud rebuild", () => {
    const previous = withTag({ id: "glimmer", name: "glimmer", subcategoryId: "folder", pastedTerms: ["glim pop"] });
    const incoming = withTag({ id: "glimmer", name: "glimmer", subcategoryId: "folder" });
    expect(preserveLocalTaxonomyMetadata(incoming, previous).tagsById.glimmer.pastedTerms).toEqual(["glim pop"]);
  });

  it("drops them with a tag the cloud copy no longer has", () => {
    const previous = withTag({ id: "glimmer", name: "glimmer", subcategoryId: "folder", pastedTerms: ["glim pop"] });
    expect(preserveLocalTaxonomyMetadata(createEmptyTaxonomy(), previous).tagsById).toEqual({});
  });
});
