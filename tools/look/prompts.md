# The generated pictures behind the photographic look

All of them were made on 2026-12-22 with Codex's built-in image generation (`gpt-6.2-sol`, effort high): no stock photos, no
third-party textures, nothing to credit. They go to `tools/look/raw/<name>.png` (gitignored, ~1–2 MB each) and
`node tools/look/pack.mjs` packs them into the strips the game loads (`public/assets/look/*.webp`, ~4.3 MB in all at High).
To redo one: ask for it with the shared line plus its own, save it under the same name, run `pack.mjs <strip>`.

## Leaf sprays (leaves.webp)

Shared: Every image: 1024x1024, TRANSPARENT background, one plant spray for a game foliage card, seen flat from the front, stem enters at the bottom centre and the spray fans out upward and sideways and fills about 90 percent of the frame, dense and leafy with an irregular leafy outline and some small see-through gaps, fresh midsummer foliage, natural varied greens, even diffuse overcast light, no cast shadow, no pot, no text, photographic, crisp leaf edges.

- `chestnut.png` – horse chestnut (Aesculus hippocastanum) branch end with 9 to 12 big palmate leaves of 7 leaflets each.
- `maple.png` – Norway maple (Acer platanoides) branch end, 30 to 40 lobed leaves.
- `linden.png` – small-leaved linden (Tilia cordata) branch end, very dense, 80 or more heart-shaped leaves.
- `birch.png` – silver birch branch end, thin hanging twigs, very many small triangular leaves.
- `elm.png` – elm / poplar branch end, very dense, more than a hundred small oval leaves.
- `oak.png` – pedunculate oak branch end, 40 to 60 lobed leaves in clusters.
- `pine.png` – Scots pine branch end with several dense tufts of long blue-green needles on orange-brown twigs.
- `spruce.png` – Norway spruce bough, flat, dense short dark green needles on drooping side twigs, brown central twig.
- `willow.png` – weeping willow: a bundle of long thin hanging shoots with narrow leaves; here the stems start at the TOP centre and hang straight down to the bottom, the bundle about 45 percent of the frame wide.
- `shrub.png` – dense garden shrub (lilac / privet) piece, very dense small leaves, rounded outline.
- `thuja.png` – thuja occidentalis spray, dense flat scale foliage, bright to dark green.
- `fruit.png` – apple / cherry tree branch end, 50 to 70 oval leaves.

## Ground (ground.webp, ground512.webp)

Shared: Every image: square, a perfectly seamless tileable texture scan, straight top-down orthographic (walls: straight frontal), completely even diffuse lighting, no shadows, no vignette, no perspective, no large unique features that would show when repeated, no text, realistic photo scan look, natural unsaturated colours.

- `grass.png` – a mown city lawn in summer, about 2 x 2 metres, short grass blades, a few clover leaves and slightly dry blades, mid green, even.
- `meadow.png` – rough unmown yard grass, about 2.5 x 2.5 metres, mixed green and straw-dry blades, small weeds, some bare earth showing between.
- `dirt.png` – trodden dry earth path, about 2 x 2 metres, light grey-brown, small pebbles, a few grass wisps.
- `sand.png` – fine pale river beach sand, about 2 x 2 metres, soft wind ripples and footworn dimples, very even.
- `forest.png` – pine forest floor, about 2 x 2 metres, brown fallen needles on pale sandy soil, small cones and twigs, a little moss.
- `asphalt_new.png` – fresh dark city road asphalt, about 2.5 x 2.5 metres, fine dark aggregate, very even.

## Walls and roofs, bark, foliage, pavers (walls.webp, leaves.webp, ground.webp)

- `concrete.png` – weathered pale grey concrete slab surface, about 2.5 x 2.5 metres, fine pores, faint stains, no joints.
- `plaster.png` – painted exterior render of an apartment house wall, about 3 x 3 metres, neutral light grey-white, fine grain, very faint rain streaks and patches.
- `brick_red.png` – old red facing brick wall, running bond, exactly 8 bricks wide and 24 courses high so it tiles, thin light mortar, varied brick tones, slight weathering.
- `brick_white.png` – white-cream silicate brick wall, running bond, exactly 8 bricks wide and 24 courses high so it tiles, thin grey mortar, slightly dirty.
- `bitumen.png` – old flat roof covered with bitumen felt, about 4 x 4 metres, dark grey, mineral grain, faint seams and patches.
- `bark.png` – tree bark of an old linden, about 1 x 1 metres, vertical grey-brown ridges and furrows.
Shared: Every image: square, a perfectly seamless tileable texture scan, straight top-down orthographic (walls and foliage: straight frontal), completely even diffuse lighting, no shadows, no vignette, no perspective, no large unique features that would show when repeated, no text, realistic photo scan look, natural unsaturated colours.

- `foliage.png` – a dense leafy surface of a clipped hedge or tree crown, about 1.5 x 1.5 metres, hundreds of small overlapping leaves with small dark gaps between them, medium green, even all over.
- `pavers_grey.png` – grey concrete block paving of a city pavement, rectangular blocks 200 x 100 mm in running bond, exactly 10 blocks wide and 20 rows high in the image so that it tiles, thin sand-filled joints, slightly worn, small tone differences between blocks.
- `pavers_red.png` – the same paving in worn terracotta red concrete blocks: rectangular 200 x 100 mm blocks in running bond, exactly 10 blocks wide and 20 rows high, thin sand-filled joints.
- `slate.png` – an old corrugated asbestos-cement sheet roof (Ukrainian 'shyfer'), straight on, vertical waves, exactly 14 waves across the image, horizontal sheet overlaps every half image, weathered light grey with a little moss.
- `metalroof.png` – a painted sheet metal roof with vertical standing seams, exactly 5 seams across the image, neutral light grey, a little dirt.
- `granite.png` – polished grey-brown granite facade cladding, square slabs, exactly 3 x 3 slabs in the image, thin joints, fine speckled grain.

## Sky (clouds.webp; asked for as wide as the tool allows, ideally 3:1)

- `clouds_a.png` – a wide cylindrical panorama of a real summer sky with scattered fair-weather cumulus clouds, high quality photograph. The sun is high and behind the camera, so the clouds are bright white on top with soft light-grey flat bases. The bottom edge of the image is exactly the horizon (no ground, no trees, no buildings: only sky down to the bottom edge); the top edge is about 60 degrees above it. The clouds get smaller, flatter and denser toward the horizon as in reality, a few large ones higher up; about 40 percent of the sky is covered. The left and right edges join seamlessly. Clean even deep blue sky between the clouds, no haze gradient, no sun, no birds, no aeroplanes, no text.
- `clouds_b.png` – a wide cylindrical panorama of a real sky with high thin cirrus streaks and a few small altocumulus fields, high quality photograph, neutral white clouds with very soft feathery edges, about 35 percent covered. The bottom edge is exactly the horizon (no ground, no trees, no buildings: only sky down to the bottom edge); the top edge is about 60 degrees above it. The left and right edges join seamlessly. Clean even deep blue sky between the clouds, no sun, no birds, no aeroplanes, no contrails, no text.

## Window panes (windows.webp)

- `windows.png` – a square 1024x1024 or larger atlas, a strict 4 x 4 grid of 16 equal square cells with no borders, gaps or frames between the cells. Every cell is filled completely, edge to edge, with what one sees straight through the glass of an ordinary Ukrainian apartment window by day from outside (NO window frame, NO wall, NO reflection, just what is behind the glass): white tulle net curtains hanging in folds, beige half-drawn curtains, closed white roller blind, horizontal blinds, tulle with a pot plant on the sill, a dim room with a lamp, a dim room with a wardrobe, dark green curtains, a cat on the sill before tulle, a kitchen with shelves in dim light, and similar everyday variants, all different. Straight frontal view, soft dim interior light, photographic, muted colours, no people, no text.

## The opening (opening.webp, veil.webp): not generated

- `opening.webp` is a picture of the game itself: 1920 x 1080 at High, by day, missions off, the camera at `fly.pose(0)` over the
  start spot, the HUD hidden (`magick still.png -quality 72 -define webp:method=6 opening.webp`). Take it again when the city looks
  different from there, or the change from the still to the live picture shows (`ui/flyin.js`).
- `veil.webp` is the thin cloud drifting over that still: the cirrus cover of `clouds.webp` (its lowest third) as the alpha of a
  white picture, 1400 px wide:
  `magick -size 2048x684 xc:white \( clouds.webp -crop 2048x684+0+1368 +repage -colorspace gray -level 6%,100% \) -alpha off -compose CopyOpacity -composite -resize 1400x -quality 60 veil.webp`
