# Passenger models: license and provenance

All `*.glb` files in this folder are derived from Quaternius character packs,
released under **CC0 1.0 Universal (public domain)**. No attribution is required;
it is given here anyway.

- Ultimate Modular Men Pack: https://quaternius.com/packs/ultimatemodularcharacters.html
- Ultimate Modular Women Pack: https://quaternius.com/packs/ultimatemodularwomen.html
- License: https://creativecommons.org/publicdomain/zero/1.0/

## Source files

Downloaded from the mirror https://github.com/trebeljahr/quaternius-showcase
(which lists them as CC0-1.0 in its LICENSES.md), commit
`e47a86cdc6a7c57ea8c8e515602953da2e24c50e`, path `public/glb/modular_{men,women}/`.

| output | source | source SHA-256 |
|---|---|---|
| m_casual.glb  | modular_men/Casual.glb    | dc2d86e50075e372df870bb60cee46c56033cc2ecb28722523caab93ab1d0111 |
| m_casual2.glb | modular_men/Casual2.glb   | 19c23a1878366238926ddb81de036a7a628c7f6840a3082f4ba5b6488d5586d4 |
| m_suit.glb    | modular_men/Suit.glb      | a9896c1468fadbd24a89a2f86eecd8d47ae5ec6b3ef267b2194dc3b8bb9fb3d0 |
| w_casual.glb  | modular_women/Casual.glb  | 522cd442880c6769bdf079f1a2161a1aaffe78b32f1de64fb990644b2e327fea |
| w_formal.glb  | modular_women/Formal.glb  | f1b635c27f9fc2b200eb188ba18c625e7d9b0e19d46e8e4d1695e6100fa3735d |
| w_suit.glb    | modular_women/Suit.glb    | af53a5b6a7c3f1b790ba647934da87613020d141916c2e3f15b88eaad5aff32b |

## Animation clips

These source files contain **no animation clips** (skeleton + skin only).
All motion in the game (walk, idle, sit, turn, slap reaction, chewing) is
procedural, in `src/view/person-models-gltf.js`.

## Processing

`tools/build-people.mjs` (gltf-transform 4.2.1 + meshoptimizer 0.22.0):
merge the 4 skinned parts into one primitive, bake a relaxed grip into the hands
(fingers closed together and curled, thumb opposed, whole hand scaled 0.86 about
the wrist) and then drop the finger joints (21 joints remain), replace materials with vertex colours and a slot id (TEXCOORD_0.u)
so the game can recolour outfits, simplify to ~1.7k triangles, and use flat
normals. No Draco/meshopt compression, so no runtime decoders are needed.
