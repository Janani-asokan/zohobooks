/*
 * Put existing states into the one form the tax rules compare.
 *
 * canonicalState() now reads "TN", "TAMILNADU" and "Jammu & Kashmir" as the places they are, but it only runs
 * when something is written. A shop that already imported a customer list keeps whatever the spreadsheet
 * said, and the comparison that chooses between CGST + SGST and IGST still reads "TN" as somewhere other than
 * "Tamil Nadu" -- so that customer goes on being billed as an interstate sale.
 *
 * Master records only: customers, vendors, and the shop's own state. Invoices are deliberately left exactly
 * as they were issued. A bill that has gone to a customer and into a GST return is a record of what was
 * charged, and rewriting last quarter's place of supply underneath a filed return would be worse than the
 * wrong letters it corrects. Those are for the shop to amend if it chooses.
 *
 * Only values that resolve to a known state are touched; anything unrecognised -- a genuinely foreign place of
 * supply on an export invoice, say -- is left alone.
 */
CREATE TEMP TABLE state_fix(key text PRIMARY KEY, name text NOT NULL) ON COMMIT DROP;
INSERT INTO state_fix(key, name) VALUES
  ('andamanandnicobarislands', 'Andaman and Nicobar Islands'),
  ('andhrapradesh', 'Andhra Pradesh'),
  ('arunachalpradesh', 'Arunachal Pradesh'),
  ('assam', 'Assam'),
  ('bihar', 'Bihar'),
  ('chandigarh', 'Chandigarh'),
  ('chhattisgarh', 'Chhattisgarh'),
  ('dadraandnagarhavelianddamananddiu', 'Dadra and Nagar Haveli and Daman and Diu'),
  ('delhi', 'Delhi'),
  ('goa', 'Goa'),
  ('gujarat', 'Gujarat'),
  ('haryana', 'Haryana'),
  ('himachalpradesh', 'Himachal Pradesh'),
  ('jammuandkashmir', 'Jammu and Kashmir'),
  ('jharkhand', 'Jharkhand'),
  ('karnataka', 'Karnataka'),
  ('kerala', 'Kerala'),
  ('ladakh', 'Ladakh'),
  ('lakshadweep', 'Lakshadweep'),
  ('madhyapradesh', 'Madhya Pradesh'),
  ('maharashtra', 'Maharashtra'),
  ('manipur', 'Manipur'),
  ('meghalaya', 'Meghalaya'),
  ('mizoram', 'Mizoram'),
  ('nagaland', 'Nagaland'),
  ('odisha', 'Odisha'),
  ('puducherry', 'Puducherry'),
  ('punjab', 'Punjab'),
  ('rajasthan', 'Rajasthan'),
  ('sikkim', 'Sikkim'),
  ('tamilnadu', 'Tamil Nadu'),
  ('telangana', 'Telangana'),
  ('tripura', 'Tripura'),
  ('uttarpradesh', 'Uttar Pradesh'),
  ('uttarakhand', 'Uttarakhand'),
  ('westbengal', 'West Bengal'),
  ('an', 'Andaman and Nicobar Islands'),
  ('ap', 'Andhra Pradesh'),
  ('ar', 'Arunachal Pradesh'),
  ('as', 'Assam'),
  ('br', 'Bihar'),
  ('cg', 'Chhattisgarh'),
  ('ch', 'Chandigarh'),
  ('ct', 'Chhattisgarh'),
  ('dd', 'Dadra and Nagar Haveli and Daman and Diu'),
  ('dl', 'Delhi'),
  ('dn', 'Dadra and Nagar Haveli and Daman and Diu'),
  ('ga', 'Goa'),
  ('gj', 'Gujarat'),
  ('hp', 'Himachal Pradesh'),
  ('hr', 'Haryana'),
  ('jh', 'Jharkhand'),
  ('jk', 'Jammu and Kashmir'),
  ('ka', 'Karnataka'),
  ('kl', 'Kerala'),
  ('la', 'Ladakh'),
  ('ld', 'Lakshadweep'),
  ('mh', 'Maharashtra'),
  ('ml', 'Meghalaya'),
  ('mn', 'Manipur'),
  ('mp', 'Madhya Pradesh'),
  ('mz', 'Mizoram'),
  ('nl', 'Nagaland'),
  ('od', 'Odisha'),
  ('or', 'Odisha'),
  ('pb', 'Punjab'),
  ('py', 'Puducherry'),
  ('rj', 'Rajasthan'),
  ('sk', 'Sikkim'),
  ('tg', 'Telangana'),
  ('tn', 'Tamil Nadu'),
  ('tr', 'Tripura'),
  ('ts', 'Telangana'),
  ('ua', 'Uttarakhand'),
  ('uk', 'Uttarakhand'),
  ('up', 'Uttar Pradesh'),
  ('wb', 'West Bengal'),
  ('orissa', 'Odisha'),
  ('pondicherry', 'Puducherry'),
  ('pondichery', 'Puducherry'),
  ('uttaranchal', 'Uttarakhand'),
  ('newdelhi', 'Delhi'),
  ('nctofdelhi', 'Delhi'),
  ('delhinct', 'Delhi'),
  ('andamanandnicobar', 'Andaman and Nicobar Islands'),
  ('andamannicobarislands', 'Andaman and Nicobar Islands'),
  ('damananddiu', 'Dadra and Nagar Haveli and Daman and Diu'),
  ('dadraandnagarhaveli', 'Dadra and Nagar Haveli and Daman and Diu');

UPDATE customers c SET state = f.name FROM state_fix f
 WHERE f.key = regexp_replace(replace(lower(c.state), '&', 'and'), '[^a-z]', '', 'g') AND c.state <> f.name;

UPDATE vendors v SET state = f.name FROM state_fix f
 WHERE f.key = regexp_replace(replace(lower(v.state), '&', 'and'), '[^a-z]', '', 'g') AND v.state <> f.name;

UPDATE organizations o SET state = f.name FROM state_fix f
 WHERE f.key = regexp_replace(replace(lower(o.state), '&', 'and'), '[^a-z]', '', 'g') AND o.state <> f.name;
