import {VolumeStudy} from '../volume/VolumeStudy';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtk from "@kitware/vtk.js/vtk";
export function ctFuser(study:VolumeStudy) {
    if(!study.ct)
    {
        return;
    }
    const ct = study.ct;
    const pet=study.pet;
    const pet_geometry=study.pet.geometry;
    const ct_geometry=study.ct?.geometry;
    const[px,py,pz]=pet_geometry.dimensions;
    const[cx,cy,cz]=ct_geometry.dimensions;
    const ct_stride= cx*cy
    //direction moved in real world by moving in either x,y,z
    const x_direction= [pet_geometry.direction[0],pet_geometry.direction[3],pet_geometry.direction[6]];
    const y_direction= [pet_geometry.direction[1],pet_geometry.direction[4],pet_geometry.direction[7]];
    const z_direction= [pet_geometry.direction[2],pet_geometry.direction[5],pet_geometry.direction[8]];

    // the transpose of the direction moved in x,y,z by movement in i,j,k
    const xt_direction= [ct_geometry.direction[0],ct_geometry.direction[1],ct_geometry.direction[2]];
    const yt_direction= [ct_geometry.direction[3],ct_geometry.direction[4],ct_geometry.direction[5]];
    const zt_direction= [ct_geometry.direction[6],ct_geometry.direction[7],ct_geometry.direction[8]];

    const fused=new Float32Array(px*py*pz*2);
    let v=0;
    for(let k=0;k<pz;k++)
    {
        const sz=pet_geometry.spacing[2]*k;
        for(let j=0;j<py;j++)
        {
            const sy=pet_geometry.spacing[1]*j;

            for(let i=0;i<px;i++)
            {
                const sx=pet_geometry.spacing[0]*i;
                //Pet scan to World coords

                const wx=pet_geometry.origin[0]+x_direction[0]*sx+x_direction[1]*sy+x_direction[2]*sz;
                const wy=pet_geometry.origin[1]+y_direction[0]*sx+y_direction[1]*sy+y_direction[2]*sz;
                const wz=pet_geometry.origin[2]+z_direction[0]*sx+z_direction[1]*sy+z_direction[2]*sz;


                //Ct coords corresponding to the world coords
                //re-centering to ct space
                const dx=wx-ct_geometry.origin[0];
                const dy=wy-ct_geometry.origin[1];
                const dz=wz-ct_geometry.origin[2];

                const ci=(xt_direction[0]*dx+xt_direction[1]*dy+xt_direction[2]*dz)/ct_geometry.spacing[0];
                const cj=(yt_direction[0]*dx+yt_direction[1]*dy+yt_direction[2]*dz)/ct_geometry.spacing[1];
                const ck=(zt_direction[0]*dx+zt_direction[1]*dy+zt_direction[2]*dz)/ct_geometry.spacing[2];
                //interpolating ct values so that they land in integers
                let ct_value=-1000
                if(ci>=0 && ci<=cx-1 && ck>=0 && ck<=cz-1 && cj<=cy-1 && cj>=0)
                {

                    const i_max=Math.min(Math.ceil(ci),cx-1);
                    const j_max=Math.min(Math.ceil(cj),cy-1);
                    const k_max=Math.min(Math.ceil(ck),cz-1);
                    const i_min=Math.floor(ci);
                    const j_min=Math.floor(cj);
                    const k_min=Math.floor(ck);

                    const alpha_x=ci-i_min;
                    const alpha_y=cj-j_min;
                    const alpha_z=ck-k_min;

                    const base00=k_min*ct_stride+j_min*cx;
                    const base01=k_min*ct_stride+j_max*cx;
                    const base10=k_max*ct_stride+j_min*cx;
                    const base11=k_max*ct_stride+j_max*cx;

                    //interpolate across x
                    const c00=ct.scalars[base00+i_min]*(1-alpha_x)+ct.scalars[base00+i_max]*alpha_x;
                    const c01=ct.scalars[base01+i_min]*(1-alpha_x)+ct.scalars[base01+i_max]*alpha_x;
                    const c10=ct.scalars[base10+i_min]*(1-alpha_x)+ct.scalars[base10+i_max]*alpha_x;
                    const c11=ct.scalars[base11+i_min]*(1-alpha_x)+ct.scalars[base11+i_max]*alpha_x;

                    //interpolate across y
                    const c0=c00*(1-alpha_y)+c01*alpha_y;
                    const c1=c10*(1-alpha_y)+c11*alpha_y;

                    //interpolate across z

                    ct_value=c0*(1-alpha_z)+c1*alpha_z;



                }
                fused[v*2]=ct_value;
                fused[v*2+1]=pet.scalars[v];
                v++;


            }
        }
    }

    const image=vtkImageData.newInstance();
    image.setDimensions(pet_geometry.dimensions);
    image.setSpacing(pet_geometry.spacing);
    image.setOrigin(pet_geometry.origin);
    image.setDirection(new Float32Array(pet_geometry.direction));
    const scalars = vtkDataArray.newInstance({
        name: 'fused',
        numberOfComponents: 2,
        values: fused,
    });
    image.getPointData().setScalars(scalars);
    return image;


}
