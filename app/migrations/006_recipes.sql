-- Recipes and the plan. Recipes are copies the server reads from their sites and refreshes daily; phones read them and
-- never write them. The plan, the cooking history and which product an ingredient means are the household's, changed
-- by phones like the list.

-- A recipe-book site whose recipes the household sees: its books.json and the listing of each book's recipes.
CREATE TABLE recipe_sources (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    url text NOT NULL,
    fetched_at timestamptz,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    UNIQUE (household_id, url)
);

-- A copy of a recipe from the schema.org Recipe JSON-LD of its page: what the page says, nothing more.
CREATE TABLE recipes (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    source_id uuid,
    url text NOT NULL,
    -- The title of the recipe-book's book it is in.
    book text,
    name text NOT NULL CHECK (name <> ''),
    description text,
    yield text,
    -- The number in the yield, which amounts scale by.
    portions numeric CHECK (portions > 0),
    minutes int,
    -- Per portion: {kcal, carbs, protein, fat}, in kcal and grams.
    nutrition jsonb,
    ingredients text[] NOT NULL DEFAULT '{}',
    image text,
    language text,
    fetched_at timestamptz NOT NULL DEFAULT now(),
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    UNIQUE (household_id, url),
    FOREIGN KEY (household_id, source_id) REFERENCES recipe_sources ON DELETE SET NULL (source_id)
);

-- What the household intends to cook: a recipe, a link without recipe data, or free text.
CREATE TABLE plan_entries (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    recipe_id uuid,
    url text,
    text text,
    state text NOT NULL DEFAULT 'idea' CHECK (state IN ('idea', 'planned', 'ready')),
    date date,
    portions numeric CHECK (portions > 0),
    -- How many products its ingredients put on the list, for "3 of 7 bought".
    added int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, recipe_id) REFERENCES recipes
);

-- The history: what was cooked when, the date only.
CREATE TABLE cooked (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    recipe_id uuid,
    name text NOT NULL,
    date date NOT NULL,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, recipe_id) REFERENCES recipes
);

-- Which product an ingredient means, by its name as recipes write it, in lower case. None: never bought, like water.
CREATE TABLE ingredient_mappings (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> ''),
    product_id uuid,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, product_id) REFERENCES products
);
CREATE UNIQUE INDEX ingredient_mappings_name ON ingredient_mappings (household_id, lower(name));

-- Staples, such as salt and oil, are usually at home: adding a recipe leaves them off the list unless chosen.
ALTER TABLE products ADD COLUMN staple boolean NOT NULL DEFAULT false;

-- The plan entries a list item is for, and how much each asked for: [{entry_id, amount, unit}].
ALTER TABLE list_items ADD COLUMN plan jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(plan) = 'array');

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['recipe_sources', 'recipes', 'plan_entries', 'cooked', 'ingredient_mappings'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY household ON %I USING (
            household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all')$p$, t);
    END LOOP;
END $$;
