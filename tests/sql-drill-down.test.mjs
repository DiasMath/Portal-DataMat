import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWhereEqualsQuery } from '../src/lib/sql/drill-down.ts';

test('Live API filter uses DuckDB identifiers and literals', () => {
  assert.equal(
    buildWhereEqualsQuery('pet_find_by_status', 'category_name', 'Lions', 100, 'duckdb'),
    'SELECT\n    *\nFROM "pet_find_by_status"\nWHERE "category_name" = \'Lions\'\nLIMIT 100;'
  );
  assert.match(
    buildWhereEqualsQuery('pets', 'name', "Lion's den", 100, 'duckdb'),
    /WHERE "name" = 'Lion''s den'/
  );
  assert.match(
    buildWhereEqualsQuery('pets', 'is_active', true, 100, 'duckdb'),
    /WHERE "is_active" = TRUE/
  );
});

test('MySQL filter retains backticks and MySQL string escaping', () => {
  assert.match(buildWhereEqualsQuery('pets', 'name', "Lion's den"), /FROM `pets`/);
  assert.match(buildWhereEqualsQuery('pets', 'name', "Lion's den"), /WHERE `name` = 'Lion\\'s den'/);
  assert.match(buildWhereEqualsQuery('pets', 'is_active', true), /WHERE `is_active` = 1/);
});

test('null and quoted identifiers produce valid predicates', () => {
  assert.match(buildWhereEqualsQuery('pets', 'name', null, 100, 'duckdb'), /WHERE "name" IS NULL/);
  assert.match(buildWhereEqualsQuery('pets', 'name', null), /WHERE `name` IS NULL/);
  assert.match(buildWhereEqualsQuery('pet"s', 'na"me', 1, 100, 'duckdb'), /FROM "pet""s"\nWHERE "na""me" = 1/);
  assert.match(buildWhereEqualsQuery('pet`s', 'na`me', 1), /FROM `pet``s`\nWHERE `na``me` = 1/);
});
