import { supabase, isSupabaseConfigured } from "./supabaseClient";
import { CATEGORIES as LOCAL_CATEGORIES, MENU_ITEMS as LOCAL_MENU_ITEMS } from "../data/menuData";
import type { Category, MenuItem } from "../types";

const LOCAL_CATEGORIES_KEY = "suto_cafe_local_categories";
const LOCAL_MENU_KEY = "suto_cafe_local_menu_items";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string): boolean {
  return Boolean(id && UUID_REGEX.test(id));
}

function sortCategoriesList(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.name.localeCompare(b.name);
  });
}

function getLocalCategories(): Category[] {
  try {
    const raw = localStorage.getItem(LOCAL_CATEGORIES_KEY);
    return raw ? sortCategoriesList(JSON.parse(raw)) : sortCategoriesList(LOCAL_CATEGORIES);
  } catch {
    return sortCategoriesList(LOCAL_CATEGORIES);
  }
}

function saveLocalCategories(categories: Category[]) {
  try {
    localStorage.setItem(LOCAL_CATEGORIES_KEY, JSON.stringify(sortCategoriesList(categories)));
  } catch {
    // Ignore quota errors
  }
}

function getLocalMenuItems(): MenuItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_MENU_KEY);
    return raw ? JSON.parse(raw) : LOCAL_MENU_ITEMS;
  } catch {
    return LOCAL_MENU_ITEMS;
  }
}

function saveLocalMenuItems(items: MenuItem[]) {
  try {
    localStorage.setItem(LOCAL_MENU_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors
  }
}

export async function fetchCategories(): Promise<Category[]> {
  if (!isSupabaseConfigured || !supabase) {
    return getLocalCategories();
  }

  try {
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .order("display_order", { ascending: true });

    if (error || !data || data.length === 0) {
      console.warn("Supabase fetchCategories failed or empty, falling back to local data:", error);
      return getLocalCategories();
    }

    const categories: Category[] = sortCategoriesList(
      data.map((item) => ({
        id: item.id,
        name: item.name,
        icon: item.icon || "🍽️",
        sortOrder: item.display_order ?? 0,
      }))
    );

    saveLocalCategories(categories);
    return categories;
  } catch (err) {
    console.error("Exception fetching categories from Supabase:", err);
    return getLocalCategories();
  }
}

export async function saveCategory(
  categoryData: Partial<Category>,
  existingCategories?: Category[]
): Promise<{ success: boolean; category?: Category; error?: string }> {
  const trimmedName = (categoryData.name || "").trim();
  if (trimmedName.length < 2 || trimmedName.length > 50) {
    return { success: false, error: "Category name must be between 2 and 50 characters." };
  }

  const icon = (categoryData.icon || "🍽️").trim() || "🍽️";
  const parsedOrder = Number(categoryData.sortOrder);
  const sortOrder = Number.isFinite(parsedOrder) && parsedOrder >= 0 ? Math.floor(parsedOrder) : 0;

  const currentLocal = existingCategories && existingCategories.length > 0
    ? existingCategories
    : getLocalCategories();

  const duplicate = currentLocal.find(
    (c) => c.name.trim().toLowerCase() === trimmedName.toLowerCase() && c.id !== categoryData.id
  );
  if (duplicate) {
    return { success: false, error: `A category named "${duplicate.name}" already exists.` };
  }

  const existing = categoryData.id ? currentLocal.find((c) => c.id === categoryData.id) : undefined;

  if (categoryData.id && existing) {
    const updatedCategory: Category = {
      id: existing.id,
      name: trimmedName,
      icon,
      sortOrder,
    };

    if (isSupabaseConfigured && supabase && isValidUuid(existing.id)) {
      try {
        const { error } = await supabase
          .from("categories")
          .update({
            name: updatedCategory.name,
            icon: updatedCategory.icon,
            display_order: updatedCategory.sortOrder ?? 0,
          })
          .eq("id", existing.id);

        if (error) {
          if (error.code === "23505") {
            return { success: false, error: `A category named "${trimmedName}" already exists.` };
          }
          console.error("Error updating category in Supabase:", error);
          return { success: false, error: error.message || "Failed to update category in database." };
        }
      } catch (err) {
        console.error("Exception updating category in Supabase:", err);
        return { success: false, error: "Network error while updating category." };
      }
    }

    const updatedLocal = sortCategoriesList(
      currentLocal.map((c) => (c.id === existing.id ? updatedCategory : c))
    );
    saveLocalCategories(updatedLocal);
    return { success: true, category: updatedCategory };
  }

  let insertedId = `cat_${Date.now()}`;

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from("categories")
        .insert({
          name: trimmedName,
          icon,
          display_order: sortOrder,
        })
        .select("id");

      if (error) {
        if (error.code === "23505") {
          return { success: false, error: `A category named "${trimmedName}" already exists.` };
        }
        console.error("Error inserting category into Supabase:", error);
        return { success: false, error: error.message || "Failed to create category in database." };
      }

      if (data && data[0]?.id) {
        insertedId = data[0].id;
      }
    } catch (err) {
      console.error("Exception inserting category into Supabase:", err);
      return { success: false, error: "Network error while creating category." };
    }
  }

  const newCategory: Category = {
    id: insertedId,
    name: trimmedName,
    icon,
    sortOrder,
  };

  const updatedLocal = sortCategoriesList([...currentLocal, newCategory]);
  saveLocalCategories(updatedLocal);
  return { success: true, category: newCategory };
}

export async function deleteCategory(
  categoryId: string,
  currentMenuItems?: MenuItem[]
): Promise<{ success: boolean; error?: string }> {
  const localItems = currentMenuItems ?? getLocalMenuItems();
  const localRefCount = localItems.filter((item) => item.categoryId === categoryId).length;
  if (localRefCount > 0) {
    return {
      success: false,
      error: `Cannot delete this category because ${localRefCount} menu item${localRefCount > 1 ? "s" : ""} belong to it. Move or delete those items first.`,
    };
  }

  if (isSupabaseConfigured && supabase && isValidUuid(categoryId)) {
    try {
      const { count, error: countErr } = await supabase
        .from("menu_items")
        .select("id", { count: "exact", head: true })
        .eq("category_id", categoryId);

      if (countErr) {
        console.error("Error checking category items in Supabase:", countErr);
        return { success: false, error: "Could not verify whether category has linked menu items." };
      }

      if ((count ?? 0) > 0) {
        return {
          success: false,
          error: `Cannot delete this category because ${count} menu item${count! > 1 ? "s" : ""} reference it in the database. Move or delete those items first.`,
        };
      }

      const { error: delErr } = await supabase.from("categories").delete().eq("id", categoryId);
      if (delErr) {
        console.error("Error deleting category from Supabase:", delErr);
        return { success: false, error: delErr.message || "Failed to delete category from database." };
      }
    } catch (err) {
      console.error("Exception deleting category from Supabase:", err);
      return { success: false, error: "Network error while deleting category." };
    }
  }

  const currentLocal = getLocalCategories();
  saveLocalCategories(currentLocal.filter((c) => c.id !== categoryId));
  return { success: true };
}

export async function fetchMenuItems(): Promise<MenuItem[]> {
  if (!isSupabaseConfigured || !supabase) {
    return getLocalMenuItems();
  }

  try {
    const { data, error } = await supabase
      .from("menu_items")
      .select("*")
      .order("created_at", { ascending: true });

    if (error || !data || data.length === 0) {
      console.warn("Supabase fetchMenuItems failed or empty, falling back to local data:", error);
      return getLocalMenuItems();
    }

    const items: MenuItem[] = data.map((item) => ({
      id: item.id,
      categoryId: item.category_id,
      name: item.name,
      description: item.description || "",
      price: Number(item.price),
      isVeg: Boolean(item.is_veg),
      isAvailable: Boolean(item.is_available),
      imageUrl: item.image_url || undefined,
    }));

    saveLocalMenuItems(items);
    return items;
  } catch (err) {
    console.error("Exception fetching menu items from Supabase:", err);
    return getLocalMenuItems();
  }
}

export async function saveMenuItem(
  itemData: Partial<MenuItem>,
  categories: Category[]
): Promise<{ success: boolean; item?: MenuItem; error?: string }> {
  const trimmedName = (itemData.name || "").trim();
  if (trimmedName.length < 2 || trimmedName.length > 100) {
    return { success: false, error: "Item name must be between 2 and 100 characters." };
  }

  const parsedPrice = Number(itemData.price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    return { success: false, error: "Price must be a valid amount greater than ₹0." };
  }
  const normalizedPrice = Math.round(parsedPrice * 100) / 100;

  const targetCategoryId = itemData.categoryId || categories[0]?.id || "";
  if (!targetCategoryId || (categories.length > 0 && !categories.some((c) => c.id === targetCategoryId))) {
    return { success: false, error: "Please select a valid category." };
  }

  const trimmedImageUrl = itemData.imageUrl?.trim() || undefined;
  if (trimmedImageUrl) {
    try {
      const parsedUrl = new URL(trimmedImageUrl);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return { success: false, error: "Image URL must start with http:// or https://." };
      }
    } catch {
      return { success: false, error: "Please enter a valid image URL." };
    }
  }

  const currentLocal = getLocalMenuItems();

  const duplicate = currentLocal.find(
    (m) =>
      m.categoryId === targetCategoryId &&
      m.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
      m.id !== itemData.id
  );
  if (duplicate) {
    return {
      success: false,
      error: `An item named "${duplicate.name}" already exists in this category.`,
    };
  }

  const existingItem = itemData.id ? currentLocal.find((m) => m.id === itemData.id) : undefined;

  if (itemData.id && existingItem && !itemData.id.startsWith("m_")) {
    const updatedItem: MenuItem = {
      ...existingItem,
      ...itemData,
      name: trimmedName,
      description: (itemData.description ?? existingItem.description ?? "").trim(),
      price: normalizedPrice,
      categoryId: targetCategoryId,
      imageUrl: trimmedImageUrl,
    };

    if (isSupabaseConfigured && supabase && isValidUuid(updatedItem.id)) {
      if (!isValidUuid(updatedItem.categoryId)) {
        return { success: false, error: "Selected category must be saved in the database first." };
      }
      try {
        const { error } = await supabase
          .from("menu_items")
          .update({
            name: updatedItem.name,
            description: updatedItem.description,
            price: updatedItem.price,
            category_id: updatedItem.categoryId,
            is_veg: updatedItem.isVeg,
            is_available: updatedItem.isAvailable,
            image_url: updatedItem.imageUrl || null,
          })
          .eq("id", updatedItem.id);

        if (error) {
          console.error("Error updating menu item in Supabase:", error);
          return { success: false, error: error.message || "Failed to update menu item in database." };
        }
      } catch (err) {
        console.error("Exception updating menu item in Supabase:", err);
        return { success: false, error: "Network error while updating menu item." };
      }
    }

    const updatedLocal = currentLocal.map((m) => (m.id === itemData.id ? updatedItem : m));
    saveLocalMenuItems(updatedLocal);
    return { success: true, item: updatedItem };
  }

  let insertedId = itemData.id || `m_${Date.now()}`;

  if (isSupabaseConfigured && supabase) {
    if (!isValidUuid(targetCategoryId)) {
      return { success: false, error: "Selected category must exist in the database before adding items." };
    }
    try {
      const { data, error } = await supabase
        .from("menu_items")
        .insert({
          name: trimmedName,
          description: (itemData.description || "").trim(),
          price: normalizedPrice,
          category_id: targetCategoryId,
          is_veg: itemData.isVeg ?? true,
          is_available: itemData.isAvailable ?? true,
          image_url: trimmedImageUrl || null,
        })
        .select("id");

      if (error) {
        console.error("Error inserting menu item into Supabase:", error);
        return { success: false, error: error.message || "Failed to create menu item in database." };
      }

      if (data && data[0]?.id) {
        insertedId = data[0].id;
      }
    } catch (err) {
      console.error("Exception inserting menu item into Supabase:", err);
      return { success: false, error: "Network error while creating menu item." };
    }
  }

  const newItem: MenuItem = {
    id: insertedId,
    categoryId: targetCategoryId,
    name: trimmedName,
    description: (itemData.description || "").trim(),
    price: normalizedPrice,
    isVeg: itemData.isVeg ?? true,
    isAvailable: itemData.isAvailable ?? true,
    imageUrl: trimmedImageUrl,
  };

  const updatedLocal = [
    ...currentLocal.filter((m) => m.id !== newItem.id && m.id !== itemData.id),
    newItem,
  ];
  saveLocalMenuItems(updatedLocal);
  return { success: true, item: newItem };
}

export async function deleteMenuItem(itemId: string): Promise<boolean> {
  const currentLocal = getLocalMenuItems();
  const updatedLocal = currentLocal.filter((m) => m.id !== itemId);
  saveLocalMenuItems(updatedLocal);

  if (!isSupabaseConfigured || !supabase || !isValidUuid(itemId)) {
    return true;
  }

  try {
    const { error } = await supabase.from("menu_items").delete().eq("id", itemId);
    if (error) {
      console.error("Error deleting menu item from Supabase:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Exception deleting menu item from Supabase:", err);
    return false;
  }
}
