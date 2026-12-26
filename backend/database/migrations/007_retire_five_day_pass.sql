-- Keep the package row for historical orders, payments and voucher batches.
UPDATE wifi_packages SET active = false WHERE id = '5-days';
