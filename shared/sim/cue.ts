/**
 * Cue and table-bed constants. `mass` = effective cue tip mass (kg), `eTip` = tip
 * restitution, `squirt` = squirt factor (tan of the deflection ≈ squirt · a, a = tip offset
 * in R fractions), `miscue` = miscue limit for sqrt(a² + b²), `miscueKeep` = fraction of the
 * speed kept on a miscue, `tableE` = restitution cloth/slate when a ball lands, `restVz` =
 * vertical speed (m/s) below which a landing ball stays on the cloth.
 */
export const CUE = { mass: 0.54, eTip: 0.75, squirt: 0.07, miscue: 0.55, miscueKeep: 0.3, tableE: 0.5, restVz: 0.05 }
