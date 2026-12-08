"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_PRODUCT_MODE,
  parseProductMode,
  type ProductMode,
} from "@/lib/product-mode";

export function useProductMode() {
  const [productMode, setProductMode] = useState<ProductMode | null>(null);
  const [organisationId, setOrganisationId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/organisation/product-mode", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          if (!cancelled) {
            setProductMode(DEFAULT_PRODUCT_MODE);
            setReady(true);
          }
          return;
        }
        const payload = (await response.json()) as {
          organisation_id?: string | null;
          product_mode?: string;
        };
        if (!cancelled) {
          setOrganisationId(payload.organisation_id ?? null);
          setProductMode(parseProductMode(payload.product_mode));
          setReady(true);
        }
      } catch {
        if (!cancelled) {
          setProductMode(DEFAULT_PRODUCT_MODE);
          setReady(true);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return { productMode, organisationId, ready };
}
