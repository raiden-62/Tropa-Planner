from decimal import Decimal
from functools import lru_cache

from pydantic import Field

from .food_models import FoodModel, Product, key_for_product, metric_value


class Component(FoodModel):
    product: str = Field(min_length=1, max_length=80)
    fraction_percent: Decimal = Field(gt=0, le=100, max_digits=7, decimal_places=4)


class Mixture(FoodModel):
    name: str = Field(min_length=1, max_length=80)
    target_g: int = Field(default=100, gt=0, le=1_000_000)
    components: list[Component] = Field(default_factory=list, max_length=40)
    preparation: str = Field(default="", max_length=4000)


def mixture_index(recipes):
    return {key_for_product(recipe.name): recipe for recipe in recipes}


def validate_mixtures(recipes):
    by_name = mixture_index(recipes)
    if len(by_name) != len(recipes):
        raise ValueError("Названия смесей должны быть уникальны")
    open_keys = set()
    checked = set()

    def visit(key):
        if key in open_keys:
            raise ValueError("Смеси не могут ссылаться друг на друга по кругу")
        if key in checked:
            return
        open_keys.add(key)
        components = [key_for_product(item.product) for item in by_name[key].components]
        if len(components) != len(set(components)):
            raise ValueError("Добавляйте каждый ингредиент смеси один раз")
        for component in components:
            if component in by_name:
                visit(component)
        open_keys.remove(key)
        checked.add(key)

    for key in by_name:
        visit(key)


def mixture_report(trip, catalog):
    mixtures = mixture_index(trip.food_mixtures)
    products = {key_for_product(product["name"]): Product.model_validate(product) for product in catalog}
    products.update({key_for_product(product.name): product for product in trip.products})
    names = {key_for_product(part.product): part.product for recipe in mixtures.values() for part in recipe.components}
    measures = ("kcal_per_100", "protein_per_100", "fat_per_100", "carbs_per_100")

    @lru_cache(maxsize=None)
    def proportions(key):
        recipe = mixtures.get(key)
        if recipe is None:
            return {key: Decimal(1)}, True
        leaves = {}
        complete = sum(item.fraction_percent for item in recipe.components) == 100
        for item in recipe.components:
            members, ready = proportions(key_for_product(item.product))
            complete = complete and ready
            for name, fraction in members.items():
                leaves[name] = leaves.get(name, Decimal(0)) + fraction * item.fraction_percent / 100
        return leaves, complete

    result = {}
    for key, recipe in mixtures.items():
        leaves, complete = proportions(key)
        rows = [{"name": products[name].name if name in products else names[name],
                 "weight_g": float(fraction * recipe.target_g), "tags": products[name].tags if name in products else []}
                for name, fraction in leaves.items()]
        nutrition = {}
        for measure in measures:
            values = [(fraction, getattr(products.get(name), measure, None)) for name, fraction in leaves.items()]
            nutrition[measure] = float(sum(fraction * metric_value(value) for fraction, value in values)) if (
                complete and all(value is not None for _, value in values)
            ) else None
        protein, fat, carbs = (nutrition[field] for field in measures[1:])
        calculated = 4 * protein + 9 * fat + 4 * carbs if protein is not None and fat is not None and carbs is not None else None
        result[key] = {"complete": complete, "weight_g": recipe.target_g, "components": rows, "nutrition": nutrition,
                       "composition_known": complete and all(name in products and products[name].composition_known for name in leaves),
                       "tags": sorted({tag for row in rows for tag in row["tags"]}),
                       "calculated_kcal_per_100": calculated, "total_percent": float(sum(item.fraction_percent for item in recipe.components))}
    return result
