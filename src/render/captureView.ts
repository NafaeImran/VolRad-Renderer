import type vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';

/**
 * Picture of a vtk.js view at `scale` × its on-screen pixels. The frame is drawn before this returns,
 * so views captured one after another show the same moment; only the decoding is awaited.
 */
export async function captureView(grw: vtkGenericRenderWindow, scale: number): Promise<HTMLImageElement> {
    const renderWindow = grw.getRenderWindow();
    const [shot] = renderWindow.captureImages('image/png', { scale });
    // captureImages only arms the capture; the next render takes the picture and puts the size back.
    renderWindow.render();
    const image = new Image();
    image.src = await shot;
    await image.decode();
    return image;
}
