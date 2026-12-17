package notification

import (
	"database/sql"
	"github.com/yaho7/QuantBot/internal/storage"
	"testing"
	"time"
)

func TestMonitorTransitions(t *testing.T) {
	ctx := t.Context()
	stores, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer stores.Close()
	db := stores.Control.Write
	_, err = db.Exec(`INSERT INTO strategies VALUES('s','test','','paper',1,NULL);
 INSERT INTO agent_instances VALUES('s','i','b',1,1);
 INSERT INTO control_registries VALUES('s',1,'i','b',1);
 INSERT INTO notification_channels VALUES('c','test','telegram',x'00',1,'["alert","fill"]',1)`)
	if err != nil {
		t.Fatal(err)
	}
	s := New(stores.Control, [32]byte{})
	now := time.Now()
	if err := s.presence(ctx, nil, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE agent_instances SET last_seen=?", now.Unix()); err != nil {
		t.Fatal(err)
	}
	if err := s.presence(ctx, nil, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct {
		at         int64
		open, want bool
	}{{100, true, true}, {200, true, false}, {300, false, true}, {250, true, false}} {
		err := storage.WithTx(ctx, db, func(tx *sql.Tx) error {
			got, err := Observe(ctx, tx, Observation{Strategy: "s", Instance: "i", Key: "lock", Code: "risk_triggered", Severity: "warning", At: item.at, Open: item.open, Links: "{}"}, item.at)
			if got != item.want {
				t.Errorf("%d: %v, %v", item.at, got, err)
			}
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for i := 1; i <= 2; i++ {
		_, err = db.Exec(`INSERT INTO trading_events(strategy_id,capability_id,semantic,record_id,revision,instance_id,boot_id,occurred_at,observed_at,received_at,value,links)
 VALUES('s','c','fill',?,1,'i','b',1,1,1,json_object('version',?,'fill_id','f','quantity_type','incremental','instrument_id','i','side','buy'),'{"account_id":"a"}')`, i, i)
		if err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := db.QueryRow("SELECT count(*) FROM notification_deliveries").Scan(&n); err != nil || n != 5 {
		t.Fatal(n, err)
	}
}
