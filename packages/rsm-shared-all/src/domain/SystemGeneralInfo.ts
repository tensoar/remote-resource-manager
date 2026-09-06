
export interface SystemGeneralInfo {
    cpu: {
        manufacturer: string,
        brand: string,
        // speed: number,
        speedMin: number,
        speedMax: number,
        cores: number,
        physicalCores: number,
        virtualization: boolean
    };
    osInfo: {
        platform: string,
        distro: string,
        release: string,
        kernel: string,
        arch: string
    },
    system: {
        manufacturer: string,
    },
    networkInterfaces: {
        ifaceName: string,
        default: boolean,
        mac: string,
        virtual: boolean,
        mtu: number,
        speed: number | null,
        dhcp: boolean
    },
    baseboard: {
        manufacturer: string,
        model: string,
        version: string,
    }
}