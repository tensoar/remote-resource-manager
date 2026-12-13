import {useEffect, useState} from "react";
import {Modal, Pressable, View} from "react-native";
import {Typography} from "heroui-native";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

/** 统一二次确认弹窗的参数 */
export interface ConfirmState {
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
}

/**
 * 统一的二次确认弹窗。
 * Web 与原生行为一致，样式与整体卡片风格统一；确认后自动展示处理中状态，结束后关闭。
 * 调用方只需维护传入的 state，不再使用 Alert.alert / window.confirm。
 */
export function ConfirmDialog({state, onClose}: {state: ConfirmState | null; onClose: () => void}) {
    const {t} = useSettings();
    const {colors} = useAppTheme();
    const [busy, setBusy] = useState(false);

    // 关闭后重置处理中状态，避免下次打开残留
    useEffect(() => {
        if (!state) setBusy(false);
    }, [state]);

    const handleConfirm = async () => {
        if (!state || busy) return;
        setBusy(true);
        try {
            await state.onConfirm();
        } catch {
            // 失败原因由调用方通过通知提示，这里只负责收起弹窗
        } finally {
            setBusy(false);
            onClose();
        }
    };

    return (
        <Modal
            visible={!!state}
            transparent
            animationType="fade"
            statusBarTranslucent
            onRequestClose={() => {
                if (!busy) onClose();
            }}
        >
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop, padding: 20}}>
                <View style={{width: '100%', maxWidth: 400, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12, padding: 18, gap: 10}}>
                    <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{state?.title ? t(state.title) : ''}</Typography>
                    <Typography style={{fontSize: 12, lineHeight: 18, color: colors.textSecondary}}>{state?.message ? t(state.message) : ''}</Typography>
                    <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4}}>
                        <Pressable
                            onPress={() => {
                                if (!busy) onClose();
                            }}
                            disabled={busy}
                            style={{height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.elevated, opacity: busy ? 0.6 : 1}}
                        >
                            <Typography style={{fontSize: 12, color: colors.textSecondary}}>{t('取消')}</Typography>
                        </Pressable>
                        <Pressable
                            onPress={() => void handleConfirm()}
                            disabled={busy}
                            style={{
                                height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
                                backgroundColor: state?.danger ? colors.dangerSoft : colors.primarySoft, opacity: busy ? 0.6 : 1,
                            }}
                        >
                            <Typography
                                className="font-medium"
                                style={{fontSize: 12, color: state?.danger ? colors.danger : colors.primary}}
                            >
                                {busy ? t('处理中...') : t(state?.confirmText || '确认')}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
}
