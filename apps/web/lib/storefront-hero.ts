import { storeIdentity } from "./site";

export interface StorefrontHeroSlide {
  url: string;
  width: number;
  height: number;
  alt: string;
  objectPosition?: string;
}

export const storefrontHeroSlides: readonly [
  StorefrontHeroSlide,
  ...StorefrontHeroSlide[],
] = [
  storeIdentity.heroImage,
  {
    url: "/brand/visualiser-chez-vous.png",
    width: 1254,
    height: 1254,
    alt: "Un vase en céramique visualisé dans un salon lumineux",
  },
];
