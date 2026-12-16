# Anatomy label review

## Trapezius

Terminologia Anatomica names the superior fibers *descending*, the middle fibers *transverse*, and the inferior fibers *ascending*. The upper fibers reach the back of the head and neck. The middle fibers run across the upper back toward the acromion and scapular spine. The lower fibers extend from the lower thoracic back toward the scapular spine. [Terminologia Anatomica](https://ifaa.unifr.ch/Public/EntryPage/TA98%20Tree/TA98%20EN/04.3.01%20TA98%20EN.htm) · [Trapezius dissection study](https://doi.org/10.1016/0268-0033(94)90057-4)

The two bundled Fit Mit With atlases inherited swapped trapezius object names from the pinned Z-Anatomy source. Comparing the native meshes with the original BodyParts3D 4.0 surfaces confirmed the swap on both sides. The table gives the right-side reference codes and the original Z-Anatomy object names without side suffixes. [Z-Anatomy source](https://github.com/Z-Anatomy/Models-of-human-anatomy) · [BodyParts3D 4.0 archive](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)

| Anatomical portion | BodyParts3D surface | Imported source object name |
| --- | --- | --- |
| Upper, descending | FJ1521 | Ascending part of trapezius muscle |
| Middle, transverse | FJ1554 | Transverse part of trapezius muscle |
| Lower, ascending | FJ1520 | Descending part of trapezius muscle |

The compiler corrects the bindings for the two identified GLB checksums and records the mapping in `about.mesh_bindings`. Published selectors keep their anatomical meanings. The SDK applies this correction to earlier projection JSON or canonical SVGs from the same GLBs.

## Cross-checks across the atlas

- Compared all 218 selectable source regions in each bundled GLB with the named Z-Anatomy surfaces after applying the corresponding atlas fit. Every mesh matched its named upstream surface most closely among nearby candidates. The maximum sampled root-mean-square distance to that surface was 0.73 mm across both GLBs. Checked anatomical left and right against the sign of each surface's lateral position.
- Compared the biceps brachii and triceps brachii heads and both gastrocnemius heads directly against the corresponding BodyParts3D 4.0 meshes. Their assigned heads agreed with the reference. [BodyParts3D 4.0 archive](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html) · [UCSF arm anatomy](https://orthosurgery.ucsf.edu/igot/ucsf-ortho-anatomy-core)
- Checked the deltoid portions and rotator cuff against their position around the clavicle, scapular spine and humerus. Checked the biceps femoris heads by their proximal extent, the forearm head pairs by their proximal placement, and the vasti, scalenes, posterior serratus and gemelli by their relative positions. Reviewed the superior-to-inferior order of the generated rectus abdominis segments and cross-checked the [pectoral attachment review](PECTORALIS_REVIEW.md).

These checks establish region identity and orientation at the stated scope. Individual attachment geometry still awaits specialist review, and the female proportions are an illustrative fit.
