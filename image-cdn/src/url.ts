// https://gist.github.com/Sauerstoffdioxid/2a0206da9f44dde1fdfce290f38d2703
export const getLH4Params = (height: number | undefined, jpgQuality: number): string => {
  const params = [];
  if (height !== undefined) params.push(`h${height}`);
  if (jpgQuality < 100) params.push("rj", `l${jpgQuality}`);
  return params.length ? `=${params.join("-")}` : "=d";
};

export const getImageURL = (id: string, height: number | undefined, jpgQuality: number) =>
  `https://lh4.googleusercontent.com/d/${id}${getLH4Params(height, jpgQuality)}`;

export const getFullImageURL = (id: string, dpi: number | undefined, jpgQuality: number) =>
  getImageURL(id, dpi ? (dpi * 1110) / 300 : undefined, jpgQuality);
