# BIT-WiFi development status

The existing main branch supplied Express, seven USD plans and an opt-in PesePay sandbox experiment. Retain the original migration and order history. Local Node 24 and isolated PostgreSQL 18 are working. The 11 original tests passed with stubs and embedded SQL. The first development migration applied successfully. No external transactions attempted.

Next implement reserved inventory, protected orders, independent verification, asynchronous SMS and recovery. PesePay sandbox credentials and actual Reyee inventory are still needed for external validation. No deployment or portal changes.
