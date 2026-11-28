// Inngang for ENK Norge-siden. Sidefila laster denne med frappe.require.
// Modulene ligger i ./enk/. Se enk/core.js for rutetabellen.
// Komponentene er også tilgjengelige på enk_norge.* for konsolltesting.
import * as components from "./enk/components.js";
import { EnkApp } from "./enk/core.js";
import * as forms from "./enk/forms.js";
import * as format from "./enk/format.js";

frappe.provide("enk_norge");
Object.assign(enk_norge, { EnkApp, components, forms, format });
