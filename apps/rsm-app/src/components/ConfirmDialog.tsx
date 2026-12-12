import React, {useEffect, useState} from "react";
import {Modal, Pressable, View} from "react-native";
import {Typography} from "heroui-native";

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
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 20}}>
                <View style={{width: '100%', maxWidth: 400, backgroundColor: '#ffffff', borderRadius: 12, padding: 18, gap: 10}}>
                    <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>{state?.title}</Typography>
                    <Typography className="text-gray-600" style={{fontSize: 12, lineHeight: 18}}>{state?.message}</Typography>
                    <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4}}>
                        <Pressable
                            onPress={() => {
                                if (!busy) onClose();
                            }}
                            disabled={busy}
                            style={{height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f5f8', opacity: busy ? 0.6 : 1}}
                        >
                            <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                        </Pressable>
                        <Pressable
                            onPress={() => void handleConfirm()}
                            disabled={busy}
                            style={{
                                height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
                                backgroundColor: state?.danger ? '#fee2e2' : '#e0ebff', opacity: busy ? 0.6 : 1,
                            }}
                        >
                            <Typography
                                className={state?.danger ? 'font-medium text-red-600' : 'font-medium text-blue-600'}
                                style={{fontSize: 12}}
                            >
                                {busy ? '处理中...' : (state?.confirmText || '确认')}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
}
