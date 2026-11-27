// The meeting bot. The bot project (bot/, Attendee) runs it, reached by BOT_URL; this module is the stable entry point the server uses.
export { activeAttendeeBots as activeBots, startAttendeeBot as startBot, recoverAttendeeBots } from "./attendee.ts";
import { isAttendeeMeeting, recoverAttendeeBots, stopAttendeeBot } from "./attendee.ts";
import { getMeeting, updateMeeting } from "./db.ts";
import { emit } from "./events.ts";

export async function stopBot(meetingId: string) {
  const m = getMeeting(meetingId);
  if (isAttendeeMeeting(m) && await stopAttendeeBot(meetingId)) return;
  // No bot attached (never started, or Attendee forgot it): just close the meeting out.
  if (m && ["scheduled", "joining", "waiting_room"].includes(m.status)) {
    updateMeeting(meetingId, { status: "failed", error: "Stopped before the bot got in.", container: null, ended_at: Date.now() });
    emit("meeting", { id: meetingId });
  }
}

export async function recoverBots() {
  const { db } = await import("./db.ts");
  recoverAttendeeBots(db.query("SELECT * FROM meetings WHERE container LIKE 'attendee:%' AND status IN ('joining','waiting_room','recording','finalizing')").all());
}
