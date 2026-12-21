-- Whether this shop has ever been ASKED how it marks attendance, as opposed to simply never having changed the
-- default. The two were indistinguishable before: every shop read 'manual', so a shop that had bought a
-- fingerprint reader, installed it and registered fingers still handed its staff a location-only Check in
-- button, and the switch that would have fixed it sat on a settings tab nobody opened. Knowing the difference
-- lets the owner be asked the question once, on the screen they are already looking at.
ALTER TABLE shops ADD COLUMN attendance_method_set boolean NOT NULL DEFAULT false;

-- A shop that already runs on fingerprints, or that has been marking attendance for a while, has made its
-- choice in every sense that matters. Only shops that have not yet started are asked.
UPDATE shops s SET attendance_method_set = true
 WHERE s.attendance_method <> 'manual'
    OR EXISTS (SELECT 1 FROM attendance_marks m WHERE m.shop_id = s.id);
