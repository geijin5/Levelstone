/** the nine major allergens, plus gluten and caffeine, which customers ask about too (recipes.allergens) */
export const ALLERGENS = [
  { key: "milk", label: "Milk" },
  { key: "eggs", label: "Eggs" },
  { key: "peanuts", label: "Peanuts" },
  { key: "tree_nuts", label: "Tree nuts" },
  { key: "soy", label: "Soy" },
  { key: "wheat", label: "Wheat" },
  { key: "gluten", label: "Gluten" },
  { key: "fish", label: "Fish" },
  { key: "shellfish", label: "Shellfish" },
  { key: "sesame", label: "Sesame" },
  { key: "caffeine", label: "Caffeine" },
] as const;
export type Allergen = (typeof ALLERGENS)[number]["key"];
export const ALLERGEN_KEYS = ALLERGENS.map((a) => a.key) as [Allergen, ...Allergen[]];
export const allergenLabel = (k: string) => ALLERGENS.find((a) => a.key === k)?.label ?? k;
