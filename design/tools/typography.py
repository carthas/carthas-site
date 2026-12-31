"""Record real glyph sources and text extents, which element boxes cannot show."""

import asyncio


async def inspect(page, width, measure_fonts, *, components=False):
    session = await page.context.new_cdp_session(page)
    await session.send("DOM.enable")
    await session.send("CSS.enable")
    snapshot = await session.send("DOMSnapshot.captureSnapshot", {"computedStyles": ["visibility"]})
    document = snapshot["documents"][0]
    layout, nodes, strings = document["layout"], document["nodes"], snapshot["strings"]
    text_nodes = set()
    for i, node in enumerate(layout["nodeIndex"]):
        if strings[nodes["nodeName"][node]] != "#text" or strings[layout["styles"][i][0]] == "hidden":
            continue
        left, _, span, _ = layout["bounds"][i]
        if not span:
            continue
        parent = nodes["parentIndex"][node]
        ancestor = parent
        classes = set()
        while ancestor >= 0:
            classes.add(strings[nodes["nodeName"][ancestor]])
            attrs = [strings[a] for a in nodes["attributes"][ancestor]]
            classes.update(dict(zip(attrs[::2], attrs[1::2])).get("class", "").split())
            ancestor = nodes["parentIndex"][ancestor]
        if classes.intersection({"spoken-line", "svg", "unseen-field"}):
            continue
        # The component gallery also measures a focused skip link and the text inside native fields.
        if not components and classes.intersection({"TEXTAREA", "INPUT", "skip-link"}):
            continue
        if not components and (left < -0.75 or left + span > width + 0.75):
            raise ValueError(f"{page.url}: text crosses {width}px viewport: {left}, {span}")
        text_nodes.add(nodes["backendNodeId"][parent])
    glyphs = 0
    if measure_fonts:
        await session.send("DOM.getDocument")
        nodes = await session.send(
            "DOM.pushNodesByBackendIdsToFrontend", {"backendNodeIds": sorted(text_nodes)}
        )
        faces = await asyncio.gather(
            *(session.send("CSS.getPlatformFontsForNode", {"nodeId": i}) for i in nodes["nodeIds"] if i)
        )
        for result in faces:
            for face in result["fonts"]:
                if not face["isCustomFont"] or not face["familyName"].startswith("Space Grotesk"):
                    raise ValueError(f'{page.url}: fallback {face["familyName"]}')
                glyphs += face["glyphCount"]
        if not glyphs and (text_nodes or not components):
            raise ValueError(f"{page.url}: no text measured")
    await session.detach()
    return len(text_nodes), glyphs
