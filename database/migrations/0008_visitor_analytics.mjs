/**
 * Migration 0008: Privacy-Safe Station Visitor & Navigation Analytics
 *
 * Stores anonymous map visit and route-navigation counts per station and device
 * type (kiosk / mobile / desktop) with zero personal data (no IPs, no cookies).
 */

export async function up(conn) {
    await conn.query(`
        CREATE TABLE IF NOT EXISTS visitor_events (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            station_id VARCHAR(32) NOT NULL,
            event_type ENUM('visit', 'navigate') NOT NULL DEFAULT 'visit',
            device_type ENUM('kiosk', 'mobile', 'desktop') NOT NULL DEFAULT 'desktop',
            target_code VARCHAR(120) NULL,
            target_name VARCHAR(180) NULL,
            session_key VARCHAR(64) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_ve_station_type_time (station_id, event_type, created_at),
            INDEX idx_ve_dedupe (station_id, event_type, session_key, created_at),
            INDEX idx_ve_target (station_id, event_type, target_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
}

export async function down(conn) {
    await conn.query(`DROP TABLE IF EXISTS visitor_events`);
}
