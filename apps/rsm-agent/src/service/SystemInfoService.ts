import { Injectable } from "@nestjs/common";
import si from "systeminformation";
import type { SystemGeneralInfo } from "@rsm/shared-all";

@Injectable()
export class SystemInfoService {

    async getGeneralInfo() {
        return si.get({
            cpu: 'manufacturer, brand, speedMin, speedMax, cores, physicalCores, virtualization',
            osInfo: 'platform, distro, release, kernel, arch',
            system: 'manufacturer',
            networkInterfaces: 'ifaceName, default, ipv4, ipv6, ipv4subnet, ipv6subnet, mac, virtual, mtu, speed, dhcp',
        }) as Promise<SystemGeneralInfo>;
    }
}
