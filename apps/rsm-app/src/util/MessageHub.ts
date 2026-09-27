import {NormalListenerHandler} from "@/util/types";

type NotificationLevel = "info" | "warning" | "error";
type ActionType = "logout"

interface ActionPayload {
    type: 'action';
    actionType: ActionType;
}

interface NotificationPayload {
    type: 'notification';
    level: NotificationLevel;
    message: string;
    durationSec?: number;
}

export type MessagePayload = ActionPayload | NotificationPayload;

export class MessageHub {
    private static handlers: Set<NormalListenerHandler<MessagePayload>> = new Set();

    static on(handler: NormalListenerHandler<MessagePayload>) {
        MessageHub.handlers.add(handler);
    }

    static remove(handler: NormalListenerHandler<MessagePayload>) {
        MessageHub.handlers.delete(handler);
    }

    static emit(payload: MessagePayload) {
        for (const h of MessageHub.handlers) {
            h(payload);
        }
    }

    static emitNotifier(level: NotificationLevel, message: string, durationSec?: number) {
        MessageHub.emit({type: 'notification', level, message, durationSec: durationSec || 3})
    }

    static emitAction(actionType: ActionType) {
        MessageHub.emit({type: 'action', actionType});
    }
}
