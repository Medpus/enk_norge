"""Gi eksisterende ENK-eiere rollene som trengs for prosjekter og produkter."""

from enk_norge.patches.give_enk_owners_party_roles import execute as give_owner_roles


def execute():
	give_owner_roles()
