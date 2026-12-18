-- Keep fleet status and activity reads off the high-frequency metric path.
CREATE INDEX fleet_presence ON latest_samples(strategy_id,kind)
 WHERE kind IN ('status','equity');
CREATE INDEX activity_latest ON samples(observed_at DESC, strategy_id, report_id, kind)
 WHERE kind IN ('log','signal');
