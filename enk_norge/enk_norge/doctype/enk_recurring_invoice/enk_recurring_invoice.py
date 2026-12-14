from frappe.model.document import Document

from enk_norge.recurring import validate_recurring


class ENKRecurringInvoice(Document):
	def validate(self):
		validate_recurring(self)
