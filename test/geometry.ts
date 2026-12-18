export type Point = number[];

function clampedShare(along: number, squared: number): number {
  if (along <= 0 || squared === 0) return 0;
  return along >= squared ? 1 : along / squared;
}

export function distanceToLines(point: Point, lines: Point[][]): number {
  let nearest = Infinity;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const from = line[i === 0 ? 0 : i - 1];
      const to = line[i];
      const stepX = to[0] - from[0];
      const stepY = to[1] - from[1];
      const stepZ = to[2] - from[2];
      const offsetX = point[0] - from[0];
      const offsetY = point[1] - from[1];
      const offsetZ = point[2] - from[2];
      const squared = stepX * stepX + stepY * stepY + stepZ * stepZ;
      const along = stepX * offsetX + stepY * offsetY + stepZ * offsetZ;
      const t = clampedShare(along, squared);
      const x = stepX * t - offsetX;
      const y = stepY * t - offsetY;
      const z = stepZ * t - offsetZ;
      const distance = x * x + y * y + z * z;
      if (distance < nearest) nearest = distance;
    }
  }
  return Math.sqrt(nearest);
}
