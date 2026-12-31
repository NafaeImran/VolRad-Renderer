# VolRad Renderer: known bugs

Found on 2026-12-25 while testing open PRs #55 to #59 in Microsoft Edge (headless, AMD Radeon GPU).
Line numbers refer to the `rotating-pet-mip` branch at `d5c590d`.

| # | Bug | Where it comes from | Status |
|---|---|---|---|
| 1 | Thick slab is too thin at some thicknesses | PR #58 | Fixed (`SLAB_SHADER_FIX` `<=`) |
| 2 | PET MIP cine is grey and washed out on PET/CT | PR #59 | Fixed (`computeFusionWeights`) |
| 3 | Hottest organ disappears in cine after toggling SUV Threshold | PR #59 | Fixed (`opacityEditor.setLocked`) |
| 4 | Axial PET is black outside the CT's coverage | Already on `main` | Fixed (`resetCameraClippingRange(this.bounds)`) |
| 5 | TypeScript errors the build doesn't catch | Already on `main` | Fixed (`makeColorMap` stops) |

No bugs were found in PR #55 (plot over line), #56 (angle tool) or #57 (lighting and quality).

"Test PET" below is the volume from the **Load test PET** button. "A0167" is the PET/CT study
`Lung_Dx-A0167` in `src/Loader/Test Files/lung_pet_ct_dx`.

---

## 1. Thick slab is too thin at some thicknesses (PR #58)

**Steps**
1. Load the test PET and choose the 2×2 layout.
2. Go to axial slice 12 / 48 (z -50 mm).
3. In Thick Slab, choose MIP and compare 11, 12, 15 and 16 mm.

**Expected:** a thicker MIP slab is never dimmer than a thinner one.

**Actual:** the hot spot gets dimmer at 12 and 16 mm.

| Thickness | SUV on screen | Expected SUV |
|---|---|---|
| 11 mm | 6.2 | 6.3 |
| **12 mm** | **1.1** | 8.1 |
| 15 mm | 13.3 | 13.3 |
| **16 mm** | **8.0** | 15.0 |
| 17 mm | 15.0 | 15.0 |

| 11 mm | 12 mm: hot spot gone |
|---|---|
| ![MIP slab at 11 mm, hot spot visible](docs/bugs/slab-11mm.png) | ![MIP slab at 12 mm, hot spot missing](docs/bugs/slab-12mm.png) |

| 15 mm | 16 mm: dimmer than 15 mm |
|---|---|
| ![MIP slab at 15 mm, bright hot spot](docs/bugs/slab-15mm.png) | ![MIP slab at 16 mm, dimmer hot spot](docs/bugs/slab-16mm.png) |

On A0167 the PET layer dims at 6, 9, 12, 15 and 18 mm. Its smallest voxel spacing is 3 mm.

**Cause:** when the thickness is a multiple of the smallest voxel spacing, the vtk.js slab loop
ends before it takes the outermost sample on each side. The patch in `SLAB_SHADER_FIX`
(`src/render/MprView.ts:71`) corrects the sample offsets but not this comparison.

**Fix:** add a replacement to `SLAB_SHADER_FIX` that changes the loop condition:

```glsl
// from
while (distTraveled < slabThickness * 0.5)
// to
while (distTraveled <= slabThickness * 0.5)
```

This gave the expected values on the test PET from 4 mm up. It has not been tried on A0167.
Changing the inner `>` to `>=` instead is not enough: a 4 mm slab still looks like a thin slice.

**Remaining limit:** with this fix, slabs of 1 to 3 mm still look like a thin slice on the test PET
(4 mm voxels).

---

## 2. PET MIP cine is grey and washed out on PET/CT (PR #59)

**Steps**
1. Open A0167 and leave the PET / CT blend at 50%.
2. Set Max SUV to 10.
3. Click **PET MIP cine**.

**Expected:** white background, with the hottest organ black.

**Actual:** a grey block fills the volume and the hottest organ is mid-grey, so the picture doesn't
match the colour legend.

| Setting | Hottest organ (RGB) | Air (RGB) |
|---|---|---|
| 20% PET blend | 204 | 214 |
| 50% PET blend (default) | 128 | 191 |
| 100% PET blend | 0 | 255 |
| CT series set to None | 0 | 255 |

| 50% blend (default): wrong | 100% PET blend: correct |
|---|---|
| ![Cine with a grey block behind the patient](docs/bugs/cine-blend-50.png) | ![Cine with a white background and black hot spots](docs/bugs/cine-blend-100.png) |

**Cause:** the preset hides CT, but PET keeps its blend weight. `computeFusionWeights`
(`src/Tools/fusion_blend.ts:18`) returns the blend value for PET whether or not CT is visible.

**Workaround:** move the blend slider to 100% PET.

**Suggested fix (not tested):** give PET full weight when CT is hidden, either in
`computeFusionWeights` or only while the cine preset is on. The first option also changes how PET
looks in the other 3D modes when CT is hidden.

---

## 3. Hottest organ disappears in cine after toggling SUV Threshold (PR #59)

**Steps**
1. Load the test PET and click **PET MIP cine**. The bottom organ (SUV 15) is black.
2. Turn **SUV Threshold** on, then off again.

**Expected:** the organ is black again.

**Actual:** only a thin outline of the organ is left, the body disappears and the other organs fade.
It stays that way until you exit and restart the preset. Exiting the preset still restores your
earlier settings correctly.

| Before toggling | After toggling on and off |
|---|---|
| ![Cine with the bottom organ solid black](docs/bugs/cine-before-threshold.png) | ![Cine with only an outline of the bottom organ](docs/bugs/cine-after-threshold.png) |

**Likely cause (from reading the code):** the preset uses a flat opacity curve so the hottest areas
stay visible (`src/main.ts:320`). Turning the threshold off calls `rebuildOpacityEditor()`
(`src/main.ts:580`), which creates a new editor with the default curve, and that curve fades out the
highest values.

**Suggested fix (not tested):** call `opacityEditor?.setFlat(true)` again after the rebuild if the
cine preset is on.

---

## 4. Axial PET is black outside the CT's coverage (already on `main`)

**Steps**
1. Open A0167 and choose the 2×2 layout.
2. Move the axial slice to about z -809 mm, which is below the CT.

**Expected:** PET still shows. The hottest voxel in the scan (SUV 28.5) is on this slice.

**Actual:** the axial pane is completely black. The coronal and sagittal panes show the organ.

![Axial pane is black while the coronal and sagittal panes show the organ](docs/bugs/axial-outside-ct.png)

**Likely cause (from camera values):** the camera's near and far limits are set from the CT layer
only (`resetCameraClippingRange`, `src/render/MprView.ts:322` and `:359`). On this slice the limits
were 1611 to 1916 mm, but the slice is 1357 mm from the camera, so PET is cut off.

**Workaround:** set the CT series to **None (PET only)**.

**Suggested fix (not tested):** set the camera limits from the combined PET and CT bounds.

---

## 5. TypeScript errors the build doesn't catch (already on `main`)

`vite build` doesn't check types, so these don't fail the build. `tsc --noEmit` reports 5 errors on
`main` and 4 on each PR branch.

The 4 on the PR branches are all in `src/render/transferFunctions.ts` (lines 133, 137, 147 and 157):
these colour maps are missing the `stops` property that `ColorMap` requires.

---

## Not a bug

**Lung_Dx-A0168 loads as PET only.** The CT files in its PET/CT study are reformatted images with no
slice position, so the loader can't place them.
