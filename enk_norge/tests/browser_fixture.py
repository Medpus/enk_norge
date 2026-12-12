"""Fiktivt foretak og eier for nettlesertesten på tomt testsite."""

import frappe

from enk_norge.setup import complete_first_run


def seed(password):
	if frappe.local.site != "test.localhost" or not frappe.conf.allow_tests:
		raise RuntimeError("Nettleserdata kan bare opprettes på test.localhost med allow_tests.")
	complete_first_run(
		dict(
			company_name="Fiktivt nettleserforetak",
			abbr="TEST",
			organization_number="000000000",
			bank_account="00000000000",
			start_date="2026-01-01",
			address_line="Testveien 1",
			postal_code="0001",
			city="Oslo",
			phone="00000000",
			bank_name="Fiktiv testbank",
			history_confirmed=1,
			system_user_full_name="Testbruker",
			system_user_email="eier@example.invalid",
			system_user_password=password,
		)
	)
	customer = frappe.get_doc(
		dict(
			doctype="Customer",
			customer_name="Fiktiv nettleserkunde",
			customer_type="Company",
			customer_group="Commercial",
			territory="Norway",
		)
	).insert()
	frappe.get_doc(
		dict(
			doctype="Address",
			address_title=customer.name,
			address_type="Billing",
			address_line1="Fiktiv kundegate 1",
			city="Oslo",
			pincode="0001",
			country="Norway",
			links=[dict(link_doctype="Customer", link_name=customer.name)],
		)
	).insert()
